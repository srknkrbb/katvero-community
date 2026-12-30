import React from 'react';
import { ConfirmModal } from '@grafana/ui';
type Question = {message: string; finish: (result:boolean)=>void};
let show: ((question:Question)=>void)|undefined;
export function askOperator(message:string) {
  return new Promise<boolean>(finish=>show ? show({message,finish}) : finish(false));
}
export function DecisionHost(){
  const [item,setItem]=React.useState<Question>();
  const current=React.useRef<Question | undefined>(undefined);
  const close=(result:boolean)=>{
    const q=current.current;
    current.current=undefined;
    setItem(undefined);
    q?.finish(result);
  };
  React.useEffect(()=>{
    show=q=>{
      if(current.current){ q.finish(false); return; }
      current.current=q; setItem(q);
    };
    return ()=>{show=undefined; current.current?.finish(false);current.current=undefined;};
  },[]);
  const tr=navigator.language.startsWith('tr');
  return item ? <ConfirmModal isOpen title={tr?'İşlemi onayla':'Confirm action'} body={item.message}
     confirmText={tr?'Onayla':'Confirm'} dismissText={tr?'Vazgeç':'Cancel'}
     onConfirm={()=>close(true)} onDismiss={()=>close(false)} /> : null;
}
