/* C: display B's real local-client metrics and simulation controls. */
document.addEventListener('DOMContentLoaded', async () => {
  const T=window.TeamSync, el=T.el, status=el('experimentStatus');
  const target=el('targetClient');target.replaceChildren(new Option('当前浏览器客户端','self'));target.disabled=true;
  const start=el('startExperimentBtn'),stop=el('stopExperimentBtn');start.disabled=true;stop.disabled=true;
  try {
    const sim=await import('./network_simulator.js');
    const sync=await import('./reconnect_sync.js');
    const fields={connectionStatus:'connection_status',rttValue:'rtt_ms',pendingValue:'pending_count',retryValue:'retry_count',dedupValue:'dedup_count',versionValue:'room_version',recoveryValue:'recovery_time_ms',syncStatus:'sync_completed'};
    let running=false; const timeline=el('eventList');
    function render(m){for(const [id,k] of Object.entries(fields)){let value=m[k];el(id).textContent=value==null?'—':k==='sync_completed'?(value?'已同步':'未同步'):['rtt_ms','recovery_time_ms'].includes(k)?`${value} ms`:String(value);}start.disabled=running||!T.state.room||m.connection_status!=='connected';stop.disabled=!running;}
    function record(type){const p=T.text('p',`${new Date().toLocaleTimeString()} · ${type}`);timeline.prepend(p);while(timeline.children.length>100)timeline.lastElementChild.remove();}
    function updateExperiment(m){T.state.experiment={...m,active:running};}
    sync.networkEvents.addEventListener('network-event',({detail:d})=>{render(d.metrics);updateExperiment(d.metrics);if(d.type!=='metrics_changed')record(d.type+(d.error?' · '+(d.error.message||d.error.code):''));});
    document.addEventListener('teamsync:change',()=>render(sync.getMetrics()));
    start.onclick=()=>{const delay_ms=Number(el('delayInput').value),disconnect_ms=Number(el('disconnectInput').value)*1000,duplicate_count=el('duplicateSwitch').value==='true'?1:0;const r=sim.startExperiment({delay_ms,disconnect_ms,duplicate_count});if(!r.ok){status.textContent=r.error.message;return;}running=true;timeline.replaceChildren();record(`开始：延迟 ${delay_ms}ms，断连 ${disconnect_ms}ms，重复 ${duplicate_count} 次`);status.textContent='实验进行中（当前客户端）';updateExperiment(sync.getMetrics());render(sync.getMetrics());};
    stop.onclick=()=>{sim.stopExperiment();running=false;status.textContent='实验已停止';record('停止实验');updateExperiment(sync.getMetrics());render(sync.getMetrics());};
    render(sync.getMetrics());
  } catch(e){status.textContent='B 模块加载失败：'+e.message;}
});
