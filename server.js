
// server.js - Modern Multiplayer Snakes & Ladders
import fs from 'fs';
import path from 'path';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PUBLIC = path.join(process.cwd(), 'public');

app.use(express.static(PUBLIC));

// Load questions
const questionsPath = path.join(PUBLIC, 'questions.json');
let QUESTIONS = [];
try {
  QUESTIONS = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));
  console.log('Loaded questions:', QUESTIONS.length);
} catch (e) {
  console.error('Failed to load questions.json', e);
  QUESTIONS = [];
}

// Game constants
const BOARD_SIZE = 100;
const CARD_SQUARES = new Set(Array.from({length: 19}, (_,i)=> (i+1)*5).filter(n=>n!==100));
const LADDERS = new Map([[7,21],[15,25],[71,92],[85,95],[11,90]]);
const SNAKES = new Map([[97,16],[77,63],[42,27],[16,2]]);

function newDeck(){
  // Random deck of 10 cards (1..10) shuffled
  const base = [1,2,3,4,5,6,7,8,9,10];
  const deck = [];
  for (let i=0;i<10;i++) deck.push(base[Math.floor(Math.random()*base.length)]);
  return deck;
}
function initDecks(){
  const decks = {};
  for (const s of CARD_SQUARES) decks[s] = newDeck();
  return decks;
}

let game = {
  players: [], // {id,name,color,pos,skipNext,jailed,extraNextMultiplier,moveBackNext}
  turn: 0,
  started: false,
  decks: initDecks(),
  currentQuestion: null // {playerId, qid}
};

const COLORS = ['#ff6b6b','#4dabf7','#7bed9f','#ffd43b','#845ef7','#ff7eb6','#f59e0b','#10b981'];

io.on('connection', socket => {
  console.log('Connected:', socket.id);
  socket.emit('hello', { ok:true });

  socket.on('join', name => {
    if (game.started) { socket.emit('err', 'اللعبة بدأت بالفعل'); return; }
    if (game.players.find(p=>p.id===socket.id)) return;
    const p = {
      id: socket.id,
      name: name && name.trim() ? name.trim() : 'لاعب ' + (game.players.length+1),
      color: COLORS[game.players.length % COLORS.length],
      pos: 1,
      skipNext: false,
      jailed: false,
      extraNextMultiplier: 1,
      moveBackNext: false
    };
    game.players.push(p);
    io.emit('state', safeState());
  });

  socket.on('start', ()=>{
    if (game.players.length < 2) { socket.emit('err', 'يجب وجود لاعبين على الأقل'); return; }
    game.started = true;
    game.turn = 0;
    io.emit('state', safeState());
    io.emit('msg', 'بدأت اللعبة!');
  });

  socket.on('roll', ()=>{
    const idx = game.players.findIndex(p=>p.id===socket.id);
    if (idx === -1) return;
    if (!game.started) return;
    if (idx !== game.turn) return;

    const p = game.players[idx];
    if (p.skipNext){
      p.skipNext = false;
      io.emit('msg', `${p.name} تم تعطيل دوره.`);
      nextTurn();
      io.emit('state', safeState());
      return;
    }
    if (p.jailed){
      const v = randDice();
      io.emit('dice', {playerId: p.id, val: v});
      if (v === 6){
        p.jailed = false;
        moveSteps(p, 6);
        io.emit('msg', `${p.name} خرج من السجن وتحرك 6 خطوات إلى ${p.pos}`);
        applyLadderSnake(p);
      } else {
        io.emit('msg', `${p.name} لم يحصل على 6 ويبقى في السجن`);
      }
      nextTurn();
      io.emit('state', safeState());
      return;
    }

    let v = randDice();
    if (p.extraNextMultiplier && p.extraNextMultiplier > 1){
      v = v * p.extraNextMultiplier;
      p.extraNextMultiplier = 1;
    }
    io.emit('dice', {playerId: p.id, val: v});

    // Animated step-by-step
    animateMove(p, v, ()=>{
      applyLadderSnake(p);
      if (p.pos === 100){
        io.emit('win', {player: {id:p.id, name:p.name, color:p.color}});
        game.started = false;
        io.emit('state', safeState());
        return;
      }
      if (CARD_SQUARES.has(p.pos)){
        const sq = p.pos;
        if (!game.decks[sq] || game.decks[sq].length===0) game.decks[sq] = newDeck();
        const card = game.decks[sq].pop();
        io.emit('card', {playerId:p.id, card, square:sq});
        handleCard(p, card);
      } else {
        nextTurn();
        io.emit('state', safeState());
      }
    });
  });

  socket.on('answer', ({qid, choice})=>{
    if (!game.currentQuestion) return;
    const {playerId, qid: cqid} = game.currentQuestion;
    if (qid !== cqid) return;
    const q = QUESTIONS.find(x=>x.id===qid);
    if (!q) return;
    const correct = (choice === q.a);
    if (correct){
      io.emit('msg', 'إجابة صحيحة! العب مرة أخرى.');
      // نفس اللاعب يلعب من جديد (بدون nextTurn)
    } else {
      io.emit('msg', 'إجابة خاطئة.');
      nextTurn();
    }
    game.currentQuestion = null;
    io.emit('state', safeState());
  });

  socket.on('reset', ()=>{
    game = { players: [], turn: 0, started: false, decks: initDecks(), currentQuestion: null };
    io.emit('state', safeState());
  });

  socket.on('disconnect', ()=>{
    game.players = game.players.filter(p=>p.id!==socket.id);
    if (game.turn >= game.players.length) game.turn = 0;
    io.emit('state', safeState());
  });
});

function safeState(){
  return {
    players: game.players.map(p=>({id:p.id, name:p.name, color:p.color, pos:p.pos, skipNext:p.skipNext, jailed:p.jailed})),
    turn: game.turn,
    started: game.started
  };
}

function nextTurn(){
  if (game.players.length === 0) return;
  game.turn = (game.turn + 1) % game.players.length;
}

function randDice(){ return Math.floor(Math.random()*6)+1; }

function moveSteps(p, steps){
  p.pos = Math.min(100, p.pos + steps);
}

function animateMove(p, steps, done){
  let remain = steps;
  const timer = setInterval(()=>{
    if (remain <= 0){ clearInterval(timer); done && done(); return; }
    if (p.moveBackNext){
      p.pos = Math.max(1, p.pos - 1);
    } else {
      p.pos = Math.min(100, p.pos + 1);
    }
    io.emit('step', {playerId:p.id, newPos:p.pos});
    remain--;
  }, 220);
  // reset the moveBackNext flag after applied movement
  if (p.moveBackNext) p.moveBackNext = false;
}

function applyLadderSnake(p){
  if (LADDERS.has(p.pos)){
    p.pos = LADDERS.get(p.pos);
    io.emit('msg', `${p.name} صعد بالسلم إلى ${p.pos}`);
    io.emit('step', {playerId:p.id, newPos:p.pos});
  } else if (SNAKES.has(p.pos)){
    p.pos = SNAKES.get(p.pos);
    io.emit('msg', `${p.name} عضه الثعبان إلى ${p.pos}`);
    io.emit('step', {playerId:p.id, newPos:p.pos});
  }
  if (p.pos === 90){ // سلم كبير يصل إلى 90: اسحب كارت
    const sq = 90;
    if (!game.decks[sq] || game.decks[sq].length===0) game.decks[sq] = newDeck();
    const card = game.decks[sq].pop();
    io.emit('card', {playerId:p.id, card, square:sq});
    handleCard(p, card);
  }
}

function handleCard(p, card){
  // 1..10 effects
  switch(card){
    case 1: // play again
      io.emit('msg', `${p.name} حصل على: العب مرة أخرى`);
      break;
    case 2:
      p.skipNext = true; io.emit('msg', `${p.name} ممنوع من الدور القادم`); nextTurn(); break;
    case 3: {
      // server chooses question and expects answer
      if (QUESTIONS.length === 0){ io.emit('msg','لا يوجد أسئلة'); nextTurn(); break; }
      const q = QUESTIONS[Math.floor(Math.random()*QUESTIONS.length)];
      game.currentQuestion = {playerId:p.id, qid: q.id};
      io.emit('question', {playerId:p.id, q});
      break;
    }
    case 4:
      p.pos = Math.min(100, p.pos+6); io.emit('msg', `${p.name} تقدم 6 خطوات إلى ${p.pos}`); applyLadderSnake(p); nextTurn(); break;
    case 5:
      p.pos = Math.max(1, p.pos-6); io.emit('msg', `${p.name} رجع 6 خطوات إلى ${p.pos}`); applyLadderSnake(p); nextTurn(); break;
    case 6:
      p.jailed = true; io.emit('msg', `${p.name} سجن — يجب رمي 6 للخروج`); nextTurn(); break;
    case 7:
      p.extraNextMultiplier = 2; io.emit('msg', `${p.name} سيضاعف حركة الرمية القادمة`); nextTurn(); break;
    case 8:
      p.moveBackNext = true; io.emit('msg', `${p.name} سيعود للخلف بعدد حجر النرد في المرة القادمة`); nextTurn(); break;
    case 9:
      p.pos = 1; io.emit('msg', `${p.name} عاد إلى البداية`); nextTurn(); break;
    case 10:
      p.pos = 100; io.emit('win', {player:{id:p.id, name:p.name, color:p.color}}); game.started=false; break;
  }
  io.emit('state', safeState());
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Server running at http://localhost:'+PORT));
