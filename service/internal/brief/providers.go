package brief

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

type Config struct {
	MountedLocal  bool              `json:"mountedLocal"`
	Order         []string          `json:"providers"`
	Models        map[string]string `json:"models"`
	AzureResource string            `json:"azureResource"`
	CloudConsent  bool              `json:"cloudConsent"`
}
type Provider struct {
	Constrained bool
	Config
	Keys      map[string]string
	Socket    string
	Transport http.RoundTripper
}

var unavailable = errors.New("provider unavailable")
var azureName = regexp.MustCompile("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
var modelName = regexp.MustCompile("^[a-zA-Z0-9_.:/-]{1,128}$")

func (p Provider) Request(ctx context.Context, name string, signals, history []string) (string, error) {
	if name != "local" && (!p.CloudConsent || p.Keys[name] == "") {
		return "", unavailable
	}
	model := p.Models[name]
	if model == "" && name == "local" {
		model = "local"
	}
	if !modelName.MatchString(model) {
		return "", unavailable
	}
	client := http.Client{Timeout: 10 * time.Second, Transport: p.Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	url := ""
	switch name {
	case "local":
		if p.Socket == "" {
			return "", unavailable
		}
		url = "http://localhost/v1/chat/completions"
		client.Transport = &http.Transport{DisableKeepAlives: true, DialContext: func(c context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(c, "unix", p.Socket)
		}}
	case "openai":
		url = "https://api.openai.com/v1/chat/completions"
	case "azure":
		if !azureName.MatchString(p.AzureResource) {
			return "", unavailable
		}
		url = "https://" + p.AzureResource + ".openai.azure.com/openai/v1/chat/completions"
	case "anthropic":
		url = "https://api.anthropic.com/v1/messages"
	case "gemini":
		url = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
	default:
		return "", unavailable
	}
	for _, s := range signals {
		switch s {
		case "firewall_disabled", "storage_health", "agent", "path", "system", "security", "application", "delivery", "other":
		default:
			return "", unavailable
		}
	}
	for _, v := range history {
		if _, ok := advice[v]; !ok {
			return "", unavailable
		}
	}
	prompt := "You select the next diagnostic check for a monitoring incident. Return exactly one allowed code without punctuation. Prefer a previously verified check if still relevant. Signals: " + encode(signals) + ". Verified: " + encode(history) + ". Allowed codes: " + encode(options(signals))
	for _, k := range options(signals) {
		prompt += "\n" + k + " = " + advice[k]
	}
	body := map[string]any{"model": model, "messages": []map[string]string{{"role": "user", "content": prompt}}}
	if name == "anthropic" || name == "gemini" || name == "local" {
		body["max_tokens"] = 64
	} else {
		body["max_completion_tokens"] = 128
	}
	if name == "local" {
		if p.Constrained {
			var choices []string
			for _, code := range options(signals) {
				choices = append(choices, fmt.Sprintf("%q", code))
			}
			body["grammar"] = "root ::= " + strings.Join(choices, " | ")
		}
		body["temperature"] = 0
		body["seed"] = 42
	}
	if name == "openai" {
		body["store"] = false
	}
	payload, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(payload))
	if err != nil {
		return "", unavailable
	}
	req.Header.Set("Content-Type", "application/json")
	switch name {
	case "local":
	case "anthropic":
		req.Header.Set("x-api-key", p.Keys[name])
		req.Header.Set("anthropic-version", "2023-06-01")
	case "azure":
		req.Header.Set("api-key", p.Keys[name])
	default:
		req.Header.Set("Authorization", "Bearer "+p.Keys[name])
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", unavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", unavailable
	}
	var result struct {
		Choices []struct{ Message struct{ Content string } }
		Content []struct{ Text string }
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&result) != nil {
		return "", unavailable
	}
	code := ""
	if name == "anthropic" && len(result.Content) > 0 {
		code = result.Content[0].Text
	} else if len(result.Choices) > 0 {
		code = result.Choices[0].Message.Content
	}
	code = string(bytes.TrimSpace([]byte(code)))
	if _, ok := advice[code]; !ok {
		return "", unavailable
	}
	return code, nil
}
