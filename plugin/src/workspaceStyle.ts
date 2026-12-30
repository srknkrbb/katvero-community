export const skin = `
.kf .kat.kw{grid-template-columns:216px minmax(0,1fr);overflow:visible;background:#0a101a;color:#e6edf6;font:14px/1.48 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.kf .kw>nav{position:sticky;top:0;height:100vh;overflow:auto;display:flex;flex-flow:column nowrap;padding:18px 12px;background:#0e1622;gap:2px;scrollbar-width:thin}
.kw .kwbrand{display:flex;align-items:center;gap:9px;font-weight:680;letter-spacing:-.8px;font-size:23px;padding:0 9px 14px}
.kwbrand img{width:35px}
.kf .kw>nav .kwbrand button{display:none}
.kw .kwname{display:flex;align-items:center;gap:9px;padding:8px 10px;border:1px solid #27364b;border-radius:8px;background:#141f2f;color:#d9e5f6;font-weight:550;overflow-wrap:anywhere;font-size:13px}
.kw .kwgroup,.kw .kwsignal{font-size:10px;font-weight:650;letter-spacing:1.55px;color:#92a5bc;text-transform:uppercase;margin:16px 10px 4px}
.kf .kw>nav>button{flex-shrink:0;min-height:32px;padding:6px 11px;gap:11px;color:#b0bfd2}
.kf .kw>nav button.active{background:#14353c;color:#70ebd2;box-shadow:inset 2px 0 #58dec7}
.kf .kw>nav .logout{margin-top:18px;border-top:1px solid #243142;border-radius:0}
.kf .kw>.content{padding:22px clamp(16px,2.6vw,50px) 36px;width:100%;max-width:1580px;margin:0 auto}
.kw .kwtop,.kw .kwtools,.kw .kwhead,.kw .kwsource,.kw .askbar,.kw .promptrow{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.kw .kwtop{margin:0 0 20px}
.kw .kwtop h2{font-size:28px;font-weight:630;letter-spacing:-.9px;margin:4px 0 0}
.kw .kwtop small,.kw .kwbody small{color:#95a9c0;font-size:12px}
.kw .kwtools select{width:auto!important}.kw .kwtools select,.kw .kwtools button,.kw .kwcompose select{padding:7px 11px;font-size:13px;border-radius:8px;border:1px solid #2a3b51;background:#121d2c;min-height:36px}
.kw .askhero,.kw .kwcard,.kw .kwchat,.kw .kwtiles button{background:#101b2a;border:1px solid #243449;border-radius:14px;padding:20px}
.kw .askhero{overflow:hidden;position:relative;background:linear-gradient(110deg,#11282f,#112036 65%,#1c2144);border-color:#28505d;padding:22px 25px}
.kw .orbit{position:absolute;top:-26px;right:-6px;width:41%;pointer-events:none}
.kw .kwsignal{margin:0;color:#70ead5;font-size:11px}
.kw .kwbody h3{font-size:16px;margin:0;color:#e6edf6;font-weight:600;letter-spacing:-.25px}
.kw .askhero h3,.kw .kwchat>h3{position:relative;font-size:clamp(19px,2.4vw,26px);letter-spacing:-.65px;margin:6px 0 16px}
.kw .askbar{position:relative;flex-wrap:nowrap;border-radius:11px;border:1px solid #3d596d;background:#0a1422;padding:7px 8px 7px 15px;gap:12px;color:#96b6d3}
.kw .askbar:focus-within{border-color:#68e3c9}
.kf .kw .askbar input{border:0;outline:none;box-shadow:none;background:transparent;flex:1;min-width:0;color:white;font-size:15px;padding:0}
.kw .askbar input::placeholder{color:#96aac1}
.kf .kw .askbar button{background:#65e5c6;border:0;padding:8px 10px;color:#071e1c;opacity:1}
.kw .promptrow{margin-top:13px;justify-content:flex-start;gap:8px}
.kw .promptrow button{font-size:12px;padding:5px 11px;background:#162c40;border-color:#32495c;color:#c6daec;border-radius:20px}
.kw .kwtiles,.kw .kwpanes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:16px}
.kw .kwpanes{grid-template-columns:1.6fr 1fr}
.kw .kwtiles button{padding:14px 12px;text-align:left;color:#bdcbe0}
.kw .kwtiles button:hover,.kw .promptrow button:hover,.kw .kwtarget:hover{background:#1a3043;color:white;border-color:#43899d}
.kw .kwtiles span,.kw .kwtarget span:first-child{display:flex;gap:9px;align-items:center;font-size:13px}
.kw .kwtiles svg,.kw .kwtarget svg{color:#64d8c2}
.kw .kwtiles button:nth-child(2) svg{color:#eeb46b}
.kw .kwtiles button:nth-child(3) svg{color:#8dafff}
.kw .kwtiles button:nth-child(4) svg{color:#caa9fe}
.kw .kwtiles strong{display:block;font-size:30px;letter-spacing:-1px;font-weight:600;color:#f2f7ff;margin:6px 0 1px}
.kw .kwhead{margin-bottom:12px}
.kw .kwhead button{padding:3px;border:0;background:none;color:#70d6cb;font-size:13px}
.kw .kwtarget,.kw .kwsource{padding:12px 0;border:0;border-top:1px solid #25354a;border-radius:0;background:none;text-align:left;width:100%;font-size:13px}
.kw .kwtarget{display:grid;align-items:center;grid-template-columns:1.5fr 1fr 60px 17px;gap:6px}
.kw .kwok{color:#68e2bc}
.kw .kwwarn{color:#efba79}
.kw .kwcard>small{margin-top:14px}
.kw .kwchat{max-width:960px;margin:0 auto}
.kw .kwchat .kwhead{margin-bottom:25px}
.kw .kwturn{margin:10px 0;padding:5px 0 12px;border-bottom:1px solid #26374a}
.kw .kwturn strong{color:#64e7cc}
.kw .kwturn p{white-space:pre-wrap;line-height:1.7;color:#e3edf9;margin:6px 0}
.kw .kwturn details{margin-top:9px;color:#90c0fa;font-size:13px}
.kw .kwturn code{display:block;overflow-wrap:anywhere;word-break:break-word;max-width:100%;white-space:pre-wrap;color:#bdcdfa;background:#0a121e;padding:8px}
.kw .kwturn summary{cursor:pointer;margin-bottom:9px}
.kw .kwquestion{margin:0 0 16px auto;background:#233e59;padding:11px 16px;width:fit-content;max-width:85%;border-radius:14px 14px 3px 14px}
.kw .kwcompose{position:relative;padding:16px 0 6px;background:#101b2a}
.kw .kwcompose select{min-height:30px;margin-bottom:8px;max-width:100%}
.kw .kwcompose small{margin-top:9px}
.kw .kvsetup .kzcard{margin-bottom:12px}
@media(max-width:880px){.kw .kwtiles{grid-template-columns:1fr 1fr}.kw .kwpanes{grid-template-columns:1fr}.kw .orbit{opacity:.4}}
@media(max-width:800px){.kf .kat.kw{display:block}.kf .kw>nav{position:static;height:auto;max-height:65vh;padding:10px}.kf .kw>nav:not(.opened)>:not(.kwbrand){display:none}.kf .kw>nav .kwbrand button{display:flex;margin-left:auto}.kw .kwbrand{padding-bottom:0}.kw .askhero,.kw .kwtiles button,.kw .kwcard{padding:13px}.kw .kwtools small{display:none}.kw .kwtiles{gap:8px}.kw .kwtarget{grid-template-columns:1fr 52px 15px}.kw .kwtarget small{display:none}.kw .orbit{display:none}}
`;
export const rackStyle = `
.kw .kplan fieldset{border:0;min-width:0;padding:0}
.kw .kplan form{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:14px 0}
.kw .kplan :is(button,input,select){padding:8px 12px;color:#ecf4ff;background:#152132;border:1px solid #314362;border-radius:7px}
.kw .kplan button:hover,.kw .kplan button[aria-pressed=true]{border-color:#60e3cc;color:#60e3cc}
.kplan [type=number]{width:75px}
.kplan [role=status]{color:#ffce84}
.kplan .kpgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:22px;margin-top:18px}
.kw .kplan .kprow{display:block;text-align:left;width:100%;margin-bottom:7px}
.kplan .cabinet{display:grid;grid-template-columns:30px 1fr;margin-top:14px;background:#080d16;border:7px solid #34435a;border-radius:8px;max-height:540px;overflow:auto}
.kplan .cabinet div{grid-column:1;padding:6px;color:#90a4bd;border-bottom:1px solid #253148;font:12px monospace}
.kw .kplan .cabinet button{grid-column:2;display:flex;align-items:center;justify-content:space-between;gap:6px;border-radius:3px;background:linear-gradient(#334257,#151f2c);padding:3px 8px;text-align:left;font-size:12px;overflow:hidden}
.cabinet button span:last-child{width:38%;height:85%;flex:none}
.cabinet .bays{background:repeating-linear-gradient(90deg,#101925 0 12px,#58b697 12px 14px,#465262 14px 18px)}
.cabinet .ports{background:repeating-linear-gradient(90deg,#0a1019 0 7px,#97acc4 7px 9px);border-block:3px solid #697b8e}
.cabinet .power{background:radial-gradient(circle,#0b1722 30%,#63809c 35%,#0c1523 50%) 0 0/24px 24px;border-right:24px double #718096}
`;
export const panelStyle=`
.kw .kpLibrary {padding:16px;border:1px solid #324560;border-radius:12px;background:#101d2d;margin-bottom:14px}
.kw .kpLibrary summary{cursor:pointer;color:#78dfd0;font-weight:600}
.kw .kpLibrary small{display:block;color:#a7bdd6;overflow-wrap:anywhere}
.kw .kpLibrary a{color:#8bd6ff;text-decoration:underline}
.kw .kpPhoto{margin:14px 0;background:#081323;border-radius:8px;padding:12px}
.kw .kpPhoto img{display:block;max-width:100%;max-height:120px;margin-bottom:8px}
.kw .kplan .cabinet button{position:relative;padding:1px 5px}
.kw .kpFace{display:flex;width:100%;height:100%;gap:2px;background:#273341;border-inline:5px double #748599;padding:2px}
.kw .kpFace i{flex:1;background:repeating-linear-gradient(90deg,#0a0c13 0 2px,#36424f 2px 4px);border:1px solid #556575;border-top:4px solid #172331;box-shadow:inset 0 -3px #142431}
.kw .kpFace.Switch i{background:#050c11;border:2px solid #8595a6;border-bottom:3px dotted #dfb454}
.kw .kpFace.back i{background:radial-gradient(circle,#8799ab 5%,#0c1621 12%,#283745 29%,#080d14 48%,#42526a 51%,#1b2938 57%) center/38px 38px;border:1px solid #51667d}
.kw .kpFace em{width:10%;background:radial-gradient(circle,#54fac8 1px,#192734 2px) 0 0/9px 10px}
.kw .kpTag{position:absolute;left:10px;bottom:3px;background:#030910e8;color:white;font-size:11px;padding:1px 6px;border-radius:3px;max-width:92%;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.kw .cabinet button:hover .kpTag{opacity:0}
`
