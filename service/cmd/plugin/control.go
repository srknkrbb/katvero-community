package main
import (
 "bytes"
 "context"
 "io"
 "net"
 "net/http"
 "time"
)
func(p *Plugin) control(w http.ResponseWriter,r *http.Request,login,role string){
 w.Header().Set("Cache-Control","no-store")
 if role!="Admin" || !p.canMSP(login,"Viewer") || r.URL.RawQuery!="" ||
 (r.Method!="GET" && (r.Method!="POST" || r.Header.Get("X-Katvero-Setup")!="1" || r.Header.Get("Content-Type")!="application/json")){
  w.WriteHeader(403);return
 }
 tr:=&http.Transport{DisableKeepAlives:true,DialContext:func(ctx context.Context,_,_ string)(net.Conn,error){
  return (&net.Dialer{}).DialContext(ctx,"unix","/run/katvero-bus/control.sock")
 }}
 req,err:=http.NewRequestWithContext(r.Context(),r.Method,"http://control/config",nil)
 if err!=nil {w.WriteHeader(400);return}
 if r.Method=="POST"{
   b,e:=io.ReadAll(io.LimitReader(r.Body,65537))
   if e!=nil || len(b)>65536 {w.WriteHeader(413);return}
   req.Body=io.NopCloser(bytes.NewReader(b))
   req.ContentLength=int64(len(b))
   req.Header.Set("X-Operator",login)
 }
 res,err:=(&http.Client{Timeout:28*time.Second,Transport:tr}).Do(req)
 if err!=nil {w.WriteHeader(503);return}
 defer res.Body.Close()
 w.Header().Set("Content-Type","application/json")
 w.WriteHeader(res.StatusCode)
 io.Copy(w,io.LimitReader(res.Body,262144))
}
