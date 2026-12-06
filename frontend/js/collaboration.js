/* C: enqueue operations, render only authoritative server state. */
document.addEventListener('DOMContentLoaded',()=>{
 const T=window.TeamSync, el=T.el;
 const message=s=>el('roomModeHint').textContent=s;
 async function submit(type,payload){try{await T.submit(type,payload);message('操作已进入待发队列，等待服务端确认');return true;}catch(e){message(e.message);return false;}}
 function button(label,fn){const b=T.text('button',label);b.type='button';b.className='btn btn-small';b.onclick=async()=>{b.disabled=true;try{await fn();}finally{b.disabled=false;}};return b;}
 async function add(){const i=el('cardInput'),text=i.value.trim();if(!text)return;if(await submit('CARD_CREATE',{text}))i.value='';}
 el('submitCardBtn').onclick=add;el('addCardBtn').onclick=()=>el('cardInput').focus();el('cardInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)add();});
 async function addComment(){const i=el('commentInput'),text=i.value.trim(),card_id=el('commentCardId').value;if(!card_id){message('请选择评论对应的卡片');return;}if(text&&await submit('COMMENT_CREATE',{card_id,text}))i.value='';}
 el('submitCommentBtn').onclick=addComment;el('commentInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.ctrlKey&&!e.isComposing){e.preventDefault();addComment();}});
 function render(){const r=T.state.room, list=el('cardList'), select=el('commentCardId'),selected=select.value;list.replaceChildren();select.replaceChildren(new Option('请选择卡片',''));
 for(const c of r?.cards||[]){select.add(new Option(c.text.slice(0,50),c.id));const a=document.createElement('article');a.className='idea-card';const content=T.text('p',c.text);content.className='idea-card-content';const footer=document.createElement('div');footer.className='card-footer';footer.append(T.text('span','创建者：'+c.author),T.text('span',`${c.vote_count} 票`),button(c.my_vote?'取消投票':'投票',()=>submit('VOTE',{card_id:c.id,value:c.my_vote?0:1})));if(c.author_id===T.state.client_id){footer.append(button('编辑',()=>{const editor=document.createElement('textarea');editor.className='card-edit-input';editor.value=c.text;editor.maxLength=500;editor.rows=4;editor.style.width='100%';content.replaceWith(editor);footer.replaceChildren(button('保存',async()=>{const text=editor.value.trim();if(text&&await submit('CARD_UPDATE',{card_id:c.id,text}))render();}),button('取消',render));editor.focus();}),button('删除',()=>{if(confirm('确认删除这张卡片？'))return submit('CARD_DELETE',{card_id:c.id});}));}footer.append(button('评论',()=>{select.value=c.id;el('commentInput').focus();}));a.append(content,footer);list.append(a);}
 if(!list.children.length)list.append(T.text('p','暂无卡片，请发布讨论内容。'));if([...select.options].some(o=>o.value===selected))select.value=selected;
 const comments=el('commentList');comments.replaceChildren();for(const c of r?.comments||[])comments.append(T.text('p',`${c.author}（${r.cards.find(x=>x.id===c.card_id)?.text.slice(0,24)||'卡片'}）：${c.text}`));if(!comments.children.length)comments.append(T.text('p','暂无评论'));
 }
 document.addEventListener('teamsync:change',render);render();
});
