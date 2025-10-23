
// game.js
const socket = io();
const statusEl = document.getElementById('status');
const nameInput = document.getElementById('nameInput');
const joinBtn = document.getElementById('joinBtn');
const startBtn = document.getElementById('startBtn');
const resetBtn = document.getElementById('resetBtn');
const playersList = document.getElementById('playersList');
const rollBtn = document.getElementById('rollBtn');
const diceDisplay = document.getElementById('diceDisplay');
const logEl = document.getElementById('log');
const turnInfo = document.getElementById('turnInfo');
const modal = document.getElementById('modal');

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
let W = canvas.width, H = canvas.height;

let state = { players:[], turn:0, started:false };
let myId = null;

function log(msg){ const d=document.createElement('div'); d.textContent=msg; logEl.prepend(d); }

function drawBoard(){
  ctx.clearRect(0,0,W,H);
  // background gradient
  const grad = ctx.createLinearGradient(0,0,W,H);
  grad.addColorStop(0,'#0ea5e9');
  grad.addColorStop(1,'#8b5cf6');
  ctx.fillStyle = grad;
  ctx.fillRect(0,0,W,H);

  // grid
  const n=10; const cell = W/n;
  for(let i=0;i<n;i++){
    for(let j=0;j<n;j++){
      const x = j*cell, y = i*cell;
      ctx.fillStyle = (i+j)%2===0 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.08)';
      ctx.fillRect(x+4,y+4,cell-8,cell-8);
    }
  }

  // draw ladders (curved lines) and snakes
  const ladders = [[7,21],[15,25],[71,92],[85,95],[11,90]];
  const snakes  = [[97,16],[77,63],[42,27],[16,2]];

  function cellCenter(num){
    // snake pattern numbering 1..100
    const row = Math.floor((num-1)/10);
    let col = (num-1)%10;
    if (row%2===1) col = 9-col;
    const x = col*cell + cell/2;
    const y = (9-row)*cell + cell/2;
    return [x,y];
  }

  // ladders
  ctx.lineWidth = 8;
  for(const [from,to] of ladders){
    const [x1,y1] = cellCenter(from);
    const [x2,y2] = cellCenter(to);
    const g = ctx.createLinearGradient(x1,y1,x2,y2);
    g.addColorStop(0,'#22c55e'); g.addColorStop(1,'#a3e635');
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.bezierCurveTo(x1, (y1+y2)/2, x2, (y1+y2)/2, x2,y2);
    ctx.stroke();
  }

  // snakes
  ctx.lineWidth = 8;
  for(const [from,to] of snakes){
    const [x1,y1] = cellCenter(from);
    const [x2,y2] = cellCenter(to);
    const g = ctx.createLinearGradient(x1,y1,x2,y2);
    g.addColorStop(0,'#ef4444'); g.addColorStop(1,'#f97316');
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.quadraticCurveTo((x1+x2)/2, y1-40, x2,y2);
    ctx.stroke();
  }

  // draw card markers (every 5 except 100)
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '12px Tahoma';
  for(let s=5;s<100;s+=5){
    if (s===100) continue;
    const [x,y] = cellCenter(s);
    ctx.fillText('🎴', x-6, y+4);
  }

  // numbers
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.font = '11px Tahoma';
  for(let k=1;k<=100;k++){
    const row = Math.floor((k-1)/10);
    let col = (k-1)%10;
    if (row%2===1) col = 9-col;
    const x = col*cell + 6;
    const y = (9-row)*cell + 16;
    ctx.fillText(String(k), x, y);
  }

  // tokens
  for(const p of state.players){
    drawToken(p);
  }
}

function drawToken(p){
  const n = p.pos;
  const cellSize = W/10;
  const row = Math.floor((n-1)/10);
  let col = (n-1)%10;
  if (row%2===1) col = 9-col;
  const x = col*cellSize + cellSize/2;
  const y = (9-row)*cellSize + cellSize/2;

  // shadow
  ctx.beginPath();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.arc(x+2,y+2,12,0,Math.PI*2);
  ctx.fill();

  // token
  ctx.beginPath();
  ctx.fillStyle = p.color;
  ctx.arc(x,y,12,0,Math.PI*2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
}

function renderPlayersList(){
  playersList.innerHTML='';
  for(const p of state.players){
    const row = document.createElement('div');
    row.className='playerRow';
    row.innerHTML = `<div class="colorDot" style="background:${p.color}"></div>
                     <div><strong>${p.name}</strong> — خانة ${p.pos} ${p.jailed?' (سجن)':''}</div>`;
    playersList.appendChild(row);
  }
}

function renderTurn(){
  turnInfo.textContent = state.players[state.turn] ? state.players[state.turn].name : '-';
}

// Socket events
socket.on('connect', ()=>{ statusEl.textContent='متصل'; myId = socket.id; });
socket.on('disconnect', ()=>{ statusEl.textContent='منقطع'; });

socket.on('state', s=>{ state = s; renderPlayersList(); renderTurn(); drawBoard(); });
socket.on('dice', d=>{ diceDisplay.textContent = d.val; log('النرد: '+d.val); });
socket.on('step', d=>{
  const p = state.players.find(x=>x.id===d.playerId);
  if (p){ p.pos = d.newPos; drawBoard(); }
});
socket.on('card', info=>{
  log(`كارت (${info.square}): ${info.card}`);
  showCardToast(info.card);
});
socket.on('question', ({playerId, q})=>{
  // Only the player who drew the question answers; others see it as info
  showQuestion(q, playerId === myId);
});
socket.on('win', data=>{ alert(data.player.name+' فاز!'); });
socket.on('msg', m=> log(m));
socket.on('err', m=> alert(m));

// UI handlers
joinBtn.addEventListener('click', ()=>{
  const name = nameInput.value || 'لاعب';
  socket.emit('join', name);
});
startBtn.addEventListener('click', ()=> socket.emit('start'));
resetBtn.addEventListener('click', ()=> socket.emit('reset'));
rollBtn.addEventListener('click', ()=> socket.emit('roll'));

function showCardToast(card){
  // Simple toast in log already; could add animated popup
}

function showQuestion(q, interactive){
  modal.classList.remove('hidden');
  modal.innerHTML = `<div class="dialog">
      <h3>${q.q}</h3>
      <div class="qgrid">
        ${q.choices.map((c,i)=>`<button class="ans" data-i="${i}">${c}</button>`).join('')}
      </div>
      <div style="text-align:left;margin-top:10px"><button id="closeQ">إغلاق</button></div>
    </div>`;
  document.getElementById('closeQ').onclick = ()=> modal.classList.add('hidden');
  modal.querySelectorAll('.ans').forEach(btn=>{
    btn.disabled = !interactive;
    btn.style.opacity = interactive ? '1' : '0.5';
    btn.onclick = ()=>{
      if (!interactive) return;
      const choice = parseInt(btn.dataset.i,10);
      socket.emit('answer', {qid:q.id, choice});
      modal.classList.add('hidden');
    };
  });
}

window.addEventListener('resize', ()=>{
  // Keep canvas square responsive (optional: could set via CSS, but we redraw)
  const parent = canvas.parentElement.getBoundingClientRect();
  const size = Math.min(parent.width-16, 700);
  canvas.width = size; canvas.height = size;
  W = size; H = size;
  drawBoard();
});

// Initial draw
drawBoard();
