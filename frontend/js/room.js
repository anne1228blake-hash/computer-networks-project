/* C: real room API + B transport; no demo room writes. */
(() => {
  const T = window.TeamSync = window.TeamSync || {};
  T.state = {room:null, summary:null, client_id:null};
  T.adapters = {}; T.el = id => document.getElementById(id);
  T.text = (tag,value) => {const n=document.createElement(tag); n.textContent=String(value??''); return n;};
  T.id = () => crypto.randomUUID();
  const key='teamsync-real-session-v1';
  let identity=null, disconnect=null, busy=false, modules;
  T.save = () => {try {if(identity) sessionStorage.setItem(key,JSON.stringify({identity,summary:T.state.summary,version:T.state.room?.room_version})); return true;} catch {return false;}};
  T.emit = () => {T.save(); document.dispatchEvent(new Event('teamsync:change'));};
  T.call = async (name,data) => {if(typeof T.adapters[name]!=='function') throw Error('接口尚未接入'); return T.adapters[name](data);};
  async function request(path,body,token) {
    const res=await fetch(path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await res.json(); if(!res.ok||!data.ok) throw Error(data.error?.message||`HTTP ${res.status}`); return data.data;
  }
  const nameOf = id => T.state.room?.members.find(m=>m.id===id)?.name || id || '未知成员';
  function member(m){return {id:m.member_id,name:m.display_name,online:m.online};}
  function comment(c,cardId){return {id:c.comment_id,card_id:cardId,author_id:c.author_id,author:nameOf(c.author_id),text:c.text};}
  function card(c){return {id:c.card_id,author_id:c.author_id,author:nameOf(c.author_id),text:c.text,vote_count:c.vote_count||0,my_vote:Number(c.my_vote||0),comments:(c.comments||[]).map(x=>comment(x,c.card_id))};}
  function refreshDerived(){const r=T.state.room;if(!r)return; for(const c of r.cards){c.author=nameOf(c.author_id);for(const x of c.comments)x.author=nameOf(x.author_id);} r.comments=r.cards.flatMap(c=>c.comments);}
  function snapshot(s){const previous=T.state.room;T.state.room={id:s.room.room_code,room_id:s.room.room_id,name:s.room.title,members:s.members.map(member),cards:[],comments:[],room_version:s.room_version};T.state.room.cards=s.cards.map(card);refreshDerived();if(previous&&previous.room_version!==s.room_version)T.state.summary=null;T.emit();}
  function event(f){const r=T.state.room,p=f.payload;if(!r)return;
    if(f.type==='MEMBER_STATUS'){const m=member(p),i=r.members.findIndex(x=>x.id===m.id);if(i<0)r.members.push(m);else r.members[i]=m;refreshDerived();T.emit();return;}
    const c=r.cards.find(x=>x.id===p.card_id);
    switch(p.event_type){
      case 'CARD_CREATE': if(!c)r.cards.push(card(p));break;
      case 'CARD_UPDATE': if(c)c.text=p.text;break;
      case 'CARD_DELETE': r.cards=r.cards.filter(x=>x.id!==p.card_id);break;
      case 'COMMENT_CREATE': if(c&&!c.comments.some(x=>x.id===p.comment_id))c.comments.push(comment(p,p.card_id));break;
      case 'VOTE': if(c){c.vote_count=p.vote_count;if(p.member_id===T.state.client_id)c.my_vote=p.value;}break;
    }
    r.room_version=f.room_version;T.state.summary=null;refreshDerived();T.emit();
  }
  T.submit=async(type,payload)=>{if(!identity||!modules)throw Error('请先创建或加入房间');const result=await modules.sender.enqueueOperation(type,payload);if(!result.ok)throw Error(result.error?.message||'操作提交失败');return result;};
  function hint(s){T.el('roomModeHint').textContent=s;}
  function render(){const r=T.state.room;document.querySelector('.room-info').replaceChildren(T.text('span','房间名称：'+(r?.name||'尚未加入')),T.text('span','房间码：'+(r?.id||'—')));const members=r?.members||[];document.querySelector('.member-header h3').textContent=`成员（${members.length}）`;document.querySelector('.online-text').textContent=`● ${members.filter(m=>m.online).length} 人在线`;const list=document.querySelector('.member-list');list.replaceChildren(...members.map(m=>{const n=T.text('div',`${m.name} · ${m.online?'在线':'离线'}`);n.className='member';return n;}));if(!members.length)list.append(T.text('p','暂无成员'));}
  async function activate(data,summary=null){disconnect?.();identity={room_id:data.room.room_id,member_id:data.member.member_id,member_token:data.member_token};T.state.client_id=identity.member_id;T.state.summary=summary;T.state.room=null;T.save();const s=await request(`/api/rooms/${encodeURIComponent(identity.room_id)}/snapshot`,undefined,identity.member_token);snapshot(s);disconnect=modules.sync.connectRoom({...identity,onSnapshot:snapshot,onRoomEvent:event,onError:e=>hint(e?.message||'连接异常')});}
  document.addEventListener('DOMContentLoaded',async()=>{
    const input=T.el('roomCode'), nick=T.el('memberName');
    document.addEventListener('teamsync:change',render);render();
    const status=document.querySelector('.connection-status');status.textContent='未连接';
    try {modules={sync:await import('./reconnect_sync.js'),sender:await import('./reliable_sender.js')};}catch(e){hint('B 模块加载失败：'+e.message);return;}
    modules.sync.networkEvents.addEventListener('network-event',({detail:d})=>{const m=d.metrics;status.textContent=m.connection_status==='connected'?'Connected':m.connection_status; if(d.type==='operation_failed')hint('操作失败：'+(d.error?.message||'未确认'));else if(d.type==='operation_succeeded')hint('服务端已确认操作');else if(d.type==='sync_completed')hint('已连接 A/B，房间数据已同步');else if(d.type==='disconnected')hint('连接已断开，待发操作由 B 保留');});
    async function enter(join){if(busy)return;const display_name=nick.value.trim();if(!display_name||display_name.length>24){hint('昵称须为 1–24 字符');return;}const room_code=input.value.trim().toUpperCase();if(join&&!room_code){hint('请输入房间码');return;}busy=true;try {const data=await request(join?'/api/rooms/join':'/api/rooms',join?{room_code,display_name}:{title:'项目讨论室',display_name});await activate(data);input.value='';hint('房间已加入，等待 WebSocket 同步');}catch(e){hint('请求失败：'+e.message);}finally{busy=false;}}
    T.el('createRoomBtn').onclick=()=>enter(false);T.el('joinRoomBtn').onclick=()=>enter(true);input.addEventListener('keydown',e=>{if(e.key==='Enter')enter(true);});
    try {const old=JSON.parse(sessionStorage.getItem(key)||'null');if(old?.identity){identity=old.identity;const s=await request(`/api/rooms/${encodeURIComponent(identity.room_id)}/snapshot`,undefined,identity.member_token);const m=s.members.find(x=>x.member_id===identity.member_id);if(m){nick.value=m.display_name;await activate({room:s.room,member:m,member_token:identity.member_token},old.version===s.room_version?old.summary:null);}}}catch(e){sessionStorage.removeItem(key);identity=null;T.state.room=null;T.state.client_id=null;T.emit();hint('旧会话无法恢复，请重新加入房间');}
  });
})();
