package main

import (
 "encoding/json"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "time"
)

type candidate struct {
 ID, Name, Site, Network string
 Selected, Up bool
}
type setupView struct{
 At int64
 Metrics, Logs, Model, Alerts bool
 Candidates []candidate
 Editable bool
}

// Only identifiers from the most recent trusted metrics catalogue are selectable.
// No URL, credential, command or action ever crosses this API.
func(p *Plugin) connections(w http.ResponseWriter,r *http.Request,login,role string){
 if !p.canMSP(login,"Viewer") || (role!="Admin" && role!="Editor" && role!="Viewer") || r.URL.RawQuery!=""{
  w.WriteHeader(403);return
 }
 b,err:=os.ReadFile(filepath.Join(inventoryDir,"connections.json"))
 var v setupView
 now:=time.Now().Unix()
 if err!=nil || len(b)>262144 || json.Unmarshal(b,&v)!=nil || now-v.At>90 || v.At>now+5 {
  w.WriteHeader(503);return
 }
 v.Editable=role=="Admin"
 w.Header().Set("Content-Type","application/json")
 if r.Method=="GET"{json.NewEncoder(w).Encode(v);return}
 if !v.Editable || r.Method!="POST" || !v.Metrics || r.Header.Get("X-Katvero-Setup")!="1"{
  w.WriteHeader(403);return
 }
 var ids []string
 raw,err:=io.ReadAll(io.LimitReader(r.Body,16385))
 if err!=nil || len(raw)>16384 || json.Unmarshal(raw,&ids)!=nil || len(ids)<1 || len(ids)>500{w.WriteHeader(400);return}
 valid:=map[string]bool{}
 for _,c:=range v.Candidates {valid[c.ID]=true}
 for _,id:=range ids {if !valid[id]{w.WriteHeader(409);return};delete(valid,id)}
 dir:="/run/katvero-selection"
 f,err:=os.CreateTemp(dir,".new")
 if err!=nil{w.WriteHeader(503);return}
 defer os.Remove(f.Name())
 err=json.NewEncoder(f).Encode(ids)
 if err==nil{err=f.Sync()}
 if e:=f.Close();err!=nil || e!=nil || os.Rename(f.Name(),dir+"/selected.json")!=nil {w.WriteHeader(503);return}
 json.NewEncoder(w).Encode(map[string]int{"selected":len(ids)})
}
