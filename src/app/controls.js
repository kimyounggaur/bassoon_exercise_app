const $=id=>document.getElementById(id);
const {notes,keys,g}=data;
Object.assign(notes,LOW_NOTES);
const groups=[['C4','D4','E4','F4','G4','A4','B4','C5'],['C5','D5','E5','F5','G5'],['Cs4','Eb4','Fs4','Gs4','Bb4','Cs5','Eb5','Fs5']];
const modifiers=['Ctrl','Shift','Alt'];
const views={left:'왼손',thumb_left:'왼엄지',right:'오른손',thumb_right:'오른엄지'};
const aliases={Cs4:'D♭4',Eb4:'D♯4',Fs4:'G♭4',Gs4:'A♭4',Bb4:'A♯4',Cs5:'D♭5',Eb5:'D♯5',Fs5:'G♭5'};
const icon=k=>'<svg class="i" aria-hidden="true"><use href="#'+k+'"/></svg>';
const actions={
 C4:'왼엄지로 높은 도 키를 짧게 눌렀다 떼요.',
 Cs4:'왼엄지는 도♯ 키를, 오른손 새끼는 파 키를 눌러요.',
 D4:'왼손 검지와 중지로 두 구멍을 막아요.',
 Eb4:'양손 검지와 중지에 오른손 약지를 더해요.',
 E4:'왼손 중지를 띄우고 새끼로 미♭ 키를 눌러요.',
 F4:'오른손은 검지와 중지만 눌러요.',
 Fs4:'왼손 검지를 떼고 오른손 새끼로 파 키를 눌러요.',
 G4:'왼손 검지를 살짝 굴려 구멍을 반만 덮어요.',
 Gs4:'왼손 검지는 반만 덮고 오른손은 약지만 눌러요.',
 A4:'왼엄지로 높은 라 키와 도♯ 키를 함께 눌러요.',
 Bb4:'왼엄지로 두 키를 함께 누르고 오른손 새끼는 파 키에 둬요.',
 B4:'왼엄지로 높은 도 키, 오른엄지로 시♭ 키를 눌러요.',
 C5:'왼엄지는 높은 도 키를 계속 눌러요. 오른엄지는 시♭ 키를 눌러요.',
 Cs5:'왼손 중지를 띄우고 오른손 검지와 약지를 눌러요.',
 D5:'왼엄지로 높은 레 키를 누르고 양손 약지를 내려요.',
 Eb5:'왼손 중지로 높은 미♭ 키를 눌러요. 새끼의 미♭ 키도 함께 눌러요.',
 E5:'왼손 검지는 구멍 대신 높은 미 키에 둬요.',
 F5:'왼손 검지로 구멍을 반만 덮고 왼엄지는 도♯ 키를 눌러요.',
 Fs5:'왼엄지로 두 키를 누르고 양손 검지는 띄워요.',
 G5:'왼엄지로 높은 라 키를 누르고 왼손 검지 구멍을 막아요.'
};
for(const k in LOW_NOTES)actions[k]=LOW_NOTES[k].how;
let group=0, id='C4', previous=null, view='four', slow=false, stage=null;
let markTimer,toastTimer,ctx,buffer,voice,sequence=0;
const pitchName=k=>k==='C4'?'가온 도':k==='C5'?'높은 도':notes[k].sol;
const state=k=>notes[k].keys;
const active=v=>v&&v!=='opt';
function paneOf(k){
 const finger=keys[k][0];
 return (finger.includes('엄지')?'thumb_':'')+(finger.startsWith('왼')?'left':'right');
}
function fingerName(k,full=false){
 const [finger,key]=keys[k];
 const f=finger.split(' ')[1],label=key.replace(/^(엄지|새끼) /,'');
 if(f==='엄지')return label;
 if(/^[lr]h[123]$/.test(k))return f;
 if(full)return f+'('+label+')';
 return f+' '+label.replace(' 키','');
}
function words(viewName,full=false){
 const list=Object.keys(keys).filter(k=>active(state(id)[k])&&paneOf(k)===viewName);
 if(!list.length)return '떼기';
 const text=list.map(k=>fingerName(k,full)+(state(id)[k]==='half'?(full?' 반 구멍':' ½'):state(id)[k]==='flick'?(full?' · 짧게 누른 뒤 떼기':' · 짧게'):'')).join(full?' · ':' · ');
 return !full&&list.length>=4?text.replaceAll(' ','').replace(' ½','½'):text;
}
function changed(){
 if(!previous)return [];
 return Object.keys(keys).filter(k=>{
   const norm=v=>v==='on'||v==='half'?v:'off';
   return norm(state(previous)[k])!==norm(state(id)[k]);
 });
}
function advice(){
 if(!previous||id==='C4')return actions[id];
 if(previous==='C4'&&id==='C5')return '가온 도와 달리, 왼엄지로 높은 도 키를 계속 눌러요.';
 if(previous==='C4'&&id==='D4')return '왼손 검지와 중지는 그대로 두고 약지만 떼요.';
 if(changed().length!==1)return actions[id];
 const k=changed()[0], prev=state(previous)[k],now=state(id)[k];
 const finger=keys[k][0];
 const what=/^[lr]h[123]$/.test(k)?finger:finger+'의 '+keys[k][1].replace(/^(엄지|새끼) /,'');
 const verb=now==='half'?'구멍을 반만 덮어요.':now==='on'?(prev==='half'?'구멍을 다 덮어요.':'눌러요.'):'떼요.';
 return notes[previous].name+' → '+notes[id].name+' · '+what+'만 '+verb;
}
function score(){
 const {midi,name}=notes[id];
 const [symbol,clef,base,octave,line]=midi<67?['bass','낮은음자리표','G',2,6]:midi<72?['tenor','테너음자리표','D',3,6]:['treble','높은음자리표','E',4,2];
 const scale='CDEFGAB',step=7*(+name.at(-1)-octave)+scale.indexOf(name[0])-scale.indexOf(base);
 const x=85,y=40-5*step,top=Math.min(y-15,-15);
 const glyph=(key,x,y)=>'<path fill="currentColor" transform="translate('+x+' '+y+') scale(.04 -.04)" d="'+g[key]+'"/>';
 let lines='';
 for(let n=0;n<5;n++)lines+='M0 '+(10*n)+'h134';
 for(let n=10;n<=step;n+=2)lines+='M80 '+(40-n*5)+'h27';
 const acc=name.includes('♭')?glyph('flat',x-14,y):name.includes('♯')?glyph('sharp',x-14,y):'';
 $('staff').innerHTML='<svg role="img" aria-label="'+clef+' '+name+'" viewBox="-1 '+top+' 136 '+(56-top)+'"><path stroke="currentColor" opacity=".84" stroke-width="1.2" d="'+lines+'"/>'+glyph(symbol,5,40-line*5)+'<g color="#2453cb">'+acc+glyph('whole',x,y)+'</g></svg><span>'+clef+'</span>';
}
function refreshPanes(){
 if(!stage)return;
 const grid=view==='four';
 $('scene').classList.toggle('single',!grid);
 $('panes').className='panes'+(grid?'':' orbit');
 $('orbitBar').hidden=grid;
 $('leave').lastChild.textContent=songs.mode==='on'?'두 손':'네 곳';
 $('quad').setAttribute('aria-pressed',grid);
 $('front').setAttribute('aria-pressed',view==='front');
 if(grid){
  $('panes').innerHTML=Object.entries(views).filter(([v])=>songs.mode!=='on'||!v.startsWith('thumb')).map(([v,label])=>'<button class="pane" data-view="'+v+'"><span class="lens"></span><span class="badge">'+label+'</span><span class="zoom">'+icon('zoom')+'</span><span class="cap"></span></button>').join('');
  stage.setPanes(Array.from($('panes').children,el=>({view:el.dataset.view,el:el.firstElementChild})));
 }else{
  $('panes').innerHTML='<div class="whole"></div>';
  stage.setPanes([{view,el:$('panes').firstElementChild}],{orbit:true});
 }
 updateLabels();
}
function updateLabels(){
 const delta=(songs.mode==='on'?songs.next:changed()).map(paneOf);
 for(const el of $('panes').querySelectorAll('.pane')){
  const v=el.dataset.view,label=words(v);
  el.setAttribute('aria-label',views[v]+' '+words(v,true)+' · 확대');
  const cap=el.querySelector('.cap');
  cap.textContent=label;cap.classList.toggle('empty',label==='떼기');
  if(cap.clientWidth && cap.scrollHeight>cap.clientHeight+1){
   cap.textContent=Object.keys(keys).filter(k=>active(state(id)[k])&&paneOf(k)===v).map(k=>keys[k][0].split(' ')[1]+(state(id)[k]==='half'?'½':'')).join(' · ');
  }
  el.classList.toggle('changed',delta.includes(v)&&!!stage?.warm().length);
 }
 if(view!=='four')$('orbitName').textContent=view==='front'?'정면 · 드래그로 회전':views[view]+' · '+words(view);
}
function setView(name){
 if(!stage)return;
 view=name;
 refreshPanes();
}
function makePad(){
 const list=groups[group];
 const focused=$('pad').contains(document.activeElement);
 $('pad').className=group===1?'five':'';
 $('pad').innerHTML=list.map((k,i)=>{
  const label=notes[k];
  return '<button data-id="'+k+'" aria-label="'+pitchName(k)+' '+label.name+' · '+modifiers[group]+' '+(i+1)+'" aria-pressed="'+(id===k)+'" title="'+modifiers[group]+' + '+(i+1)+'"><em>'+(i+1)+'</em><b>'+label.sol+'</b><small>'+label.name+'</small></button>';
 }).join('');
 if(focused)$('pad').querySelector('[aria-pressed=true]').focus({preventScroll:true});
}
function render(){
 const p=notes[id];
 document.querySelectorAll('[data-bank]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.bank===(songs.mode?3:group)));
 $('key').textContent=groups[group].includes(id)?modifiers[group]+' + '+(groups[group].indexOf(id)+1):'';
 $('pitch').innerHTML='<strong>'+pitchName(id)+'</strong><b>'+p.name+(aliases[id]?'<small>= '+aliases[id]+'</small>':'')+'</b>';
 $('instruction').textContent=songs.mode==='on'?songs.text:advice();
 $('range').textContent=['C4 – C5','C5 – G5','C♯4 – F♯5','G2 – G3'][songs.mode?3:group];
 $('still').src=p.pic;
 $('still').alt=pitchName(id)+' '+p.name+' · '+Object.keys(views).map(v=>views[v]+' '+words(v,true)).join(', ');
 $('moveText').textContent=id==='C4'?(previous?'바뀐 키 · 플릭':'잠깐 누르는 키'):'바뀐 키';
 if(document.body.dataset.stage==='flat')$('moveText').textContent='잠깐 누르는 키';
 if(songs.mode==='on')$('moveText').textContent='다음에 바뀔 키';
 $('listen').setAttribute('aria-label',p.name+' 참고음 듣기');
 score();makePad();updateLabels();
}
function animate(){
 if(!stage)return;
 clearTimeout(markTimer);
 const delta=changed();
 stage.setSpeed(slow ? .29 : 1);
 stage.setChanged(delta);
 if(previous)stage.setNote(id,{from:previous});
 else if(id==='C4'&&!stage.state.tap)stage.flick();
 else stage.setNote(id,{instant:true});
 updateLabels();
 markTimer=setTimeout(()=>document.querySelectorAll('.changed').forEach(el=>el.classList.remove('changed')),slow?4050:2850);
}
function place(target){
 if(target!==id){previous=id;id=target;}
 render();
}
function pick(bank,index){
 const target=groups[bank]?.[index];
 if(!target)return;
 stopSound();
 group=bank;
 if(target!==id){previous=id;id=target;}
 render();animate();
}
function inform(text){
 clearTimeout(toastTimer);
 $('toast').hidden=false;$('toast').textContent=text;
 toastTimer=setTimeout(()=>$('toast').hidden=true,2400);
}
function stopSound(){
 ++sequence;
 if(voice){
  const t=ctx.currentTime;
  voice.gain.gain.cancelScheduledValues(t);voice.gain.gain.setTargetAtTime(0,t,.007);
  voice.source.stop(t+.03);voice=null;
 }
 $('listen').classList.remove('playing');
}
async function listen(){
 if(LOW_NOTES[id]){songs.sound();return;}
 stopSound();
 const token=sequence;
 try{
  ctx??=new AudioContext();
  await ctx.resume();
  buffer??=await ctx.decodeAudioData(Uint8Array.from(atob(data.mp3),c=>c.charCodeAt(0)).buffer);
  if(sequence!==token)return;
  const source=ctx.createBufferSource(),gain=ctx.createGain(),t=ctx.currentTime;
  source.buffer=buffer;source.playbackRate.value=2**((notes[id].midi-60)/12);
  gain.gain.setValueAtTime(.82,t);gain.gain.setValueAtTime(.82,t+.8);gain.gain.linearRampToValueAtTime(0,t+.94);
  source.connect(gain).connect(ctx.destination);voice={source,gain};
  $('listen').classList.add('playing');
  source.onended=()=>{if(voice?.source===source){voice=null;$('listen').classList.remove('playing')}source.disconnect();gain.disconnect()};
  source.start(t);source.stop(t+.96);
 }catch{inform('이 브라우저에서 참고음을 재생할 수 없어요.')}
}
function show(kind){
 let title='',body='';
 songs.pause();
 if(kind==='detail'){
  title=pitchName(id)+' '+notes[id].name+' 운지표';
  const optional=Object.keys(keys).filter(k=>state(id)[k]==='opt').map(k=>keys[k].join(' '));
  const dl=Object.entries(views).map(([v,name])=>'<dt>'+name+'</dt><dd>'+words(v,true)+'</dd>').join('');
  body='<div class="chart"><img alt="'+notes[id].name+' 독일식 바순 운지 그림" src="'+notes[id].chart+'"><dl>'+dl+'</dl></div><h3>연주할 때</h3><p>'+actions[id]+'</p>';
  if(id==='C4')body+='<p>소리를 시작할 때만 엄지로 키를 잠깐 눌렀다 떼는 동작을 플릭이라고 해요.</p>';
  if(optional.length)body+='<p>선택할 수 있는 키는 '+optional.join(', ')+'입니다. 시안에서는 누르지 않아요.</p>';
  if(notes[id].midi>=74)body+='<p class="notice">이 높이에서는 악기와 리드에 따라 운지가 달라져요. 선생님과 맞는 운지를 확인해 보세요.</p>';
  if(previous){
   const lines=changed().map(k=>{
    const a=state(id)[k],b=state(previous)[k];
    const verb=a==='half'?'반만 덮기':a==='on'?(b==='half'?'다 덮기':'누르기'):'떼기';
    return '<p>'+keys[k][0]+' · '+keys[k][1].replace(/^(엄지|새끼) /,'')+' <b>'+verb+'</b></p>';
   });
   if(id==='C4')lines.push('<p>왼손 엄지 · 높은 도 키 <b>짧게 눌렀다 떼기</b></p>');
   body+='<h3>'+notes[previous].name+' → '+notes[id].name+' 바뀌는 곳</h3>'+lines.join('');
  }
 }else if(kind==='shortcuts'){
  title='음 선택 단축키';
  body='<h3>Ctrl + 1~8 · 낮은 계이름</h3><p>도 C4부터 한 음씩 올라가 8에서 높은 도 C5에 도착해요.</p><h3>Shift + 1~5 · 높은 계이름</h3><p>높은 도 C5, 레 D5, 미 E5, 파 F5, 솔 G5</p><h3>Alt + 1~8 · 반음</h3><p>1~5는 C♯4, E♭4, F♯4, G♯4, B♭4<br>6~8은 C♯5, E♭5, F♯5</p><h3>지금 고른 음역에서</h3><p>숫자만 누르면 해당 순서의 음을 골라요. ← → 로 음을 옮기고 Space로 참고음을 들어요. 버튼에 초점이 있으면 Space는 버튼을 실행해요.</p><p class="notice">웹 브라우저가 Ctrl + 숫자 등을 탭 이동에 쓸 수 있어요. 이때는 화면에서 음역을 고른 뒤 숫자만 눌러 보세요.</p>';
 }else if(kind==='guide'){
  title='바순 운지 따라 하기';
  body='<h3>1. 아래에서 음을 골라요</h3><p>가온 도(C4)에서 시작해요. 낮은 계이름과 높은 계이름에 모두 있는 C5는 같은 음이에요. 이 묶음은 연습 순서를 구분해요.</p><h3>2. 앞손가락과 뒤쪽 엄지를 함께 봐요</h3><p>청록색은 누르는 키, 주황색은 바뀐 키 또는 짧게 누르는 키예요. 네 칸 중 하나를 누르면 확대되고 손가락으로 돌려 볼 수 있어요. 원래 자리로 돌아가려면 ‘네 곳’을 눌러요.</p><h3>3. 시에서 높은 도로 가 봐요</h3><p>낮은 계이름에서 시(B4)와 도(C5)를 차례로 눌러 보세요. 왼손 중지만 떼는 동작을 ‘천천히 보기’로 확인할 수 있어요. 운지표에는 바꿀 곳과 각 키의 이름이 나와요.</p><h3>4. 곡을 따라 연주해요</h3><p>아래의 ‘곡’에서 곡을 고르면 듣기, 한 음씩, 어려운 곳, 따라 연주의 네 걸음으로 익혀요. 여기서는 주황색이 다음에 바뀔 키예요. 곡에는 더 낮은 솔(G2)부터 솔(G3)까지 일곱 음을 써요. 맞게 불었는지는 앱이 듣지 않아요. 조와 운지, 숨 쉬는 자리는 강사 확인 전이에요.</p><h3>음자리표와 소리</h3><p>솔4부터 테너음자리표, 도5부터 높은음자리표를 써요. 오선과 듣기의 음높이는 같아요. 참고음은 제공된 가온 도 합성음의 재생 속도를 바꿔 만들었어요.</p><p class="notice">독일식 바순의 기본 운지 시안입니다. 반 구멍을 여는 정도와 플릭 타이밍, 고음 운지는 선생님과 확인하세요.</p>';
 }else{
  title='자료와 이용 조건';
  body='<h3>바순 운지법 배우기 · 체험 시안</h3><p>제공된 독일식 운지 자료 0.3.1과 3D 손 자료, 웹앱의 네 화면 렌더러를 연결했어요. 가온 도부터 높은 솔까지 20개 기본 운지를 담았습니다. 손과 키의 위치는 교육용 모형으로, 강사 검수 전입니다.</p><h3>음원</h3><p>제공된 표준 C4 합성음의 높이를 바꾼 참고음입니다. 특히 고음의 음색이 실제 악기와 다를 수 있어요. '+(Object.keys(data.low).length?'곡에 쓰는 낮은 음도 제공된 합성음이에요.':'곡에 쓰는 낮은 음은 앱이 계산해서 만든 소리예요.')+'</p><h3>곡</h3><p>저작권이 끝난 가락만, 가사 없이 계이름과 박으로 새로 적었어요. 원곡은 곡을 열면 나와요.</p><h3>참고 자료</h3><p><a href="https://github.com/kimyounggaur/Recorder_Fingering_Edu" target="_blank" rel="noreferrer">리코더 운지법 배우기</a> · <a href="https://www.yamaha.com/en/musical_instrument_guide/common/images/bassoon/fingering.pdf" target="_blank" rel="noreferrer">Yamaha 바순 운지표</a> · <a href="https://www.idrs.org/resources/BSNFING/BsnFingerings.pdf" target="_blank" rel="noreferrer">IDRS 독일식 바순 운지표</a></p><details><summary>원본 두 묶음의 라이선스와 출처</summary><pre></pre></details>';
 }
 $('heading').textContent=title;$('body').innerHTML=body;
 if(kind==='credits')$('body').querySelector('pre').textContent=$('licenses').content.textContent;
 $('sheet').showModal();$('sheet').scrollTop=0;
}
$('dismiss').onclick=()=>$('sheet').close();
$('sheet').onclick=e=>{if(e.target===$('sheet')){
 const r=$('sheet').getBoundingClientRect();
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('sheet').close();
}};
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>show(b.dataset.open));
$('listen').onclick=listen;
$('slow').onclick=()=>{
 slow=!slow;
 $('slow').setAttribute('aria-pressed',slow);
 animate();
};
$('replay').onclick=animate;
$('quad').onclick=()=>setView('four');
$('front').onclick=()=>setView('front');
$('leave').onclick=()=>setView('four');
$('straight').onclick=()=>stage?.setView(view);
$('panes').onclick=e=>{const pane=e.target.closest('button');if(pane)setView(pane.dataset.view)};
$('pad').onclick=e=>{const b=e.target.closest('button');if(b)pick(group,groups[group].indexOf(b.dataset.id))};
$('bank').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 const n=+b.dataset.bank,was=songs.mode;
 if(n===3){songs.list();return;}
 songs.leave();
 if(was||n!==group)pick(n,0);
};
document.addEventListener('keydown',e=>{
 if($('sheet').open||e.repeat||e.defaultPrevented||e.isComposing||e.keyCode===229||e.metaKey||e.getModifierState?.('AltGraph')||e.target.isContentEditable||e.target.closest('input,select,textarea'))return;
 const count=Number(e.ctrlKey)+Number(e.shiftKey)+Number(e.altKey);
 if(count>1)return;
 const digit=/^(?:Digit|Numpad)([1-8])$/.exec(e.code)?.[1];
 if(songs.key(e,digit,!count))return;
 if(digit){
  const n=e.ctrlKey?0:e.shiftKey?1:e.altKey?2:group;
  if(!groups[n][+digit-1])return;
  e.preventDefault();pick(n,+digit-1);
 }else if(!count){
  if(e.key==='Escape'&&view!=='four'){e.preventDefault();setView('four')}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   const list=groups[group]; const i=list.indexOf(id)+(e.key==='ArrowRight'?1:-1);
   e.preventDefault();if(list[i])pick(group,i);
  }
  if(e.code==='Space'&&!e.target.closest('button,a,summary')){e.preventDefault();listen()}
 }
});
function controls(ready){
 for(const k of ['quad','front','slow','replay'])$(k).disabled=!ready;
}
function flat(){
 stage=null;
 controls(false);
 $('status').textContent='정지 그림';
 $('mobileTitle').textContent='운지 그림';
 $('stageTitle').textContent='손가락 운지 그림';
 document.body.dataset.stage='flat';
 $('quad').hidden=$('front').hidden=true;
 document.querySelector('.settings').hidden=true;
 $('moveText').textContent='잠깐 누르는 키';
}
const songs=createSongs({$,notes,keys,icon,inform,place,tones:createTones({audio:()=>ctx??=new AudioContext(),notes,files:data.low}),
 stage:()=>stage,current:()=>id,zoomed:()=>view!=='four',panes:()=>{view='four';refreshPanes()},quiet:stopSound});
async function init(){
 controls(false);
 render();
 try{
  if(!window.WebGL2RenderingContext||!window.DecompressionStream)throw new Error('3D support unavailable');
  const created=await window.createStage($('canvas'));
  await created.learnRest();
  stage=created;
  $('canvas').addEventListener('webglcontextlost',flat,{once:true});
  document.body.dataset.stage='ready';
  $('status').textContent='';
  controls(true);
  refreshPanes();
  new ResizeObserver(()=>updateLabels()).observe($('scene'));
  stage.setNote(id,{instant:true});stage.draw();
 }catch(error){console.info('운지 그림으로 전환',String(error));flat()}
}
init();
