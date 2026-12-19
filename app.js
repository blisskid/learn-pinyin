'use strict';

// =============================================================================
// Icons & DOM Helpers
// =============================================================================

const paths = {
  planet: '<circle cx="12" cy="12" r="7"/><ellipse cx="12" cy="12" rx="12" ry="3.2" transform="rotate(-32 12 12)"/>',
  music: '<path d="M9 17V5l11-2v12M9 8l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="16" rx="3" ry="2.5"/>',
  star: '<path d="m12 2 3 6.3 6.8 1-4.9 4.8 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8L2.2 9.3l6.8-1Z"/>',
  vol: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6"/>',
  play: '<path d="M7 3.7a1 1 0 0 1 1.5-.8l13 8.3a1 1 0 0 1 0 1.6l-13 8.3A1 1 0 0 1 7 20z"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16.2 7.8-2.8 5.6-5.6 2.8 2.8-5.6z"/>',
  book: '<path d="M12 6c-2-2-6-3-10-2v15c4-1 8 0 10 2 2-2 6-3 10-2V4c-4-1-8 0-10 2zm0 0v15"/>',
  flag: '<path d="M5 21V3c5-3 8 4 15 1v10c-6 3-10-4-15-1"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  right: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  left: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  rocket: '<path d="M8 15c0-7 7-12 13-12-1 7-5 14-12 14l-1-2zm0-5-4 1-2 5 6-1m6 1-1 4-4 2 1-5M5 18l-2 3"/><circle cx="16" cy="8" r="1.5"/>'
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" class="icon ${name}">${paths[name]}</svg>`;
}

const $ = (selector) => document.querySelector(selector);
const main = $('#main');
const dialog = $('#dialog');

document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});

const activities = [
  ['story', 'book', '听故事', '故事森林', '听小兔讲故事，发现拼音的秘密。', 'stories'],
  ['quest', 'flag', '闯一闯', '拼音闯关', '拼出正确的音节，收集宝藏星星。', 'levels'],
  ['voice', 'mic', '读一读', '回声山谷', '跟着读一读，听听自己的声音。', 'voice']
];

const wordList = lessons.flatMap((lesson) => lesson.words);

// =============================================================================
// Persistence & Progress State
// =============================================================================

function stored(key) {
  try {
    return localStorage.getItem(`planet-${key}`);
  } catch {
    return null;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(`planet-${key}`, value);
  } catch { }
}

const initialScore = Number(stored('progress'));
const savedDone = stored('done');
const completed = new Set();

if (savedDone !== null) {
  savedDone.split(',').forEach((value) => {
    const n = Number(value);
    if (value !== '' && Number.isInteger(n) && n >= 0 && n < wordList.length) {
      completed.add(n);
    }
  });
} else if (Number.isInteger(initialScore) && initialScore > 0) {
  for (let k = 0; k < Math.min(wordList.length, initialScore); k++) {
    completed.add(k);
  }
}

function saveProgress() {
  save('done', [...completed].sort((a, b) => a - b).join(','));
  save('progress', String(completed.size));
}

function starCount() {
  return completed.size;
}

function lessonStars(index) {
  return (completed.has(2 * index) ? 1 : 0) + (completed.has(2 * index + 1) ? 1 : 0);
}

function completedLessonCount() {
  return lessons.filter((_, index) => lessonStars(index) === 2).length;
}

function nextUnfinishedLesson() {
  return lessons.findIndex((_, index) => lessonStars(index) < 2);
}

// =============================================================================
// App & Audio State
// =============================================================================

let muted = stored('mute') === '1';
let page = '';
let voiceIndex = 0;
let activeAudio = null;
let audioVersion = 0;
let storyState = null;
let game = null;

let recorder = null;
let stream = null;
let recordVersion = 0;
let recordTimer = null;
let recordUrl = '';
let recordState = 'idle';
let toastTimer = null;

let localTtsAvailable = false;
let localTtsEnabled = false;
let localTtsReady = false;
let localTtsInfo = '';
let retrySpeechAfter = 0;
let speechRequest = null;
let modelAudioUrl = '';

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast-show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = '';
  }, 2500);
}

function soundButton() {
  const button = $('#sound');
  button.innerHTML = icon(muted ? 'mute' : 'vol');
  button.setAttribute('aria-label', muted ? '打开声音' : '关闭声音');
  button.title = button.getAttribute('aria-label');
}

function voiceBadge(loading = false) {
  const button = $('#voice-mode');
  if (!button) return;
  if (!localTtsAvailable) {
    button.hidden = true;
    return;
  }
  button.hidden = false;
  const active = localTtsEnabled && Date.now() >= retrySpeechAfter;
  button.classList.toggle('on', active);
  button.classList.toggle('loading', loading);
  button.textContent = loading ? '合成中…' : active ? 'AI 实时语音' : '离线 AI 范读';
  button.title = (localTtsInfo ? `${localTtsInfo} · ` : '')
    + (active ? '点击切换到极速离线范读' : '点击切换到本地模型实时朗读');
}

if (location.protocol === 'http:' || location.protocol === 'https:') {
  fetch('/api/voice-config')
    .then((response) => (response.ok ? response.json() : null))
    .then((config) => {
      if (config?.localTts === true) {
        localTtsAvailable = true;
        localTtsReady = config.ready === true;
        localTtsEnabled = stored('local-tts') !== '0';
        localTtsInfo = [config.voice, config.model?.split('/').pop()].filter(Boolean).join(' · ');
        voiceBadge();
      }
    })
    .catch(() => { });
}

// Some browsers populate their voice list only after this first call.
window.speechSynthesis?.getVoices();

// =============================================================================
// Speech & Audio Playback
// =============================================================================

function releaseAudio() {
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio = null;
  }
  if (modelAudioUrl) {
    URL.revokeObjectURL(modelAudioUrl);
    modelAudioUrl = '';
  }
}

function silence() {
  audioVersion++;
  speechRequest?.abort();
  releaseAudio();
  window.speechSynthesis?.cancel();
}

function playAudio(source, done, fail) {
  const player = new Audio(source);
  activeAudio = player;
  function finish(callback) {
    if (activeAudio !== player) return;
    releaseAudio();
    callback?.();
  }
  player.onended = () => finish(done);
  player.onerror = () => finish(fail);
  player.play().catch(() => finish(fail));
}

function speakMandarin(text, done, failed) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    failed();
    return;
  }
  const version = audioVersion;
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => /^(zh|cmn)[-_](CN|Hans)([-_]|$)/i.test(v.lang))
    || voices.find((v) => /^(cmn($|[-_])|zh[-_](TW|SG|Hant)([-_]|$))/i.test(v.lang));
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang || 'zh-CN';
  utterance.rate = 0.85;
  utterance.onend = () => {
    if (version === audioVersion) done?.();
  };
  utterance.onerror = () => {
    if (version === audioVersion) failed();
  };
  speechSynthesis.speak(utterance);
}

async function speakWithModel(text, version, done, fallback) {
  const request = new AbortController();
  speechRequest = request;
  voiceBadge(true);
  const timeout = setTimeout(() => request.abort(), 25000);

  function unavailable() {
    if (version !== audioVersion) return;
    retrySpeechAfter = Date.now() + 15000;
    voiceBadge(false);
    fallback();
  }

  try {
    const response = await fetch('/api/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: request.signal
    });
    if (!response.ok) throw new Error('Speech unavailable');
    const audio = await response.blob();
    if (version !== audioVersion) return;
    if (!audio.size || !audio.type.startsWith('audio/')) throw new Error('Invalid audio');
    localTtsReady = true;
    voiceBadge(false);
    modelAudioUrl = URL.createObjectURL(audio);
    playAudio(modelAudioUrl, done, unavailable);
  } catch {
    unavailable();
  } finally {
    clearTimeout(timeout);
    if (speechRequest === request) {
      speechRequest = null;
      voiceBadge(false);
    }
  }
}

function say(text, done, onFailure) {
  silence();
  if (muted) {
    onFailure?.();
    return;
  }
  function failed() {
    toast('声音暂时无法播放，请检查设备声音后重试。');
    onFailure?.();
  }
  function fallback() {
    const systemVoice = () => speakMandarin(text, done, failed);
    if (localClips[text]) playAudio(localClips[text], done, systemVoice);
    else systemVoice();
  }
  if (localTtsEnabled && Date.now() >= retrySpeechAfter) {
    speakWithModel(text, audioVersion, done, fallback);
  } else {
    fallback();
  }
}

function audible() {
  if (muted) {
    muted = false;
    save('mute', '0');
    soundButton();
  }
}

function soundControl() {
  muted = !muted;
  save('mute', muted ? '1' : '0');
  silence();
  soundButton();
  if (storyState) {
    storyState.playing = false;
    drawStory();
  }
  toast(muted ? '声音已关闭' : '声音已打开');
}

// =============================================================================
// UI Templates & Modal Helpers
// =============================================================================

function btn(action, label, kind = 'soft', sym = '') {
  return `<button class="${kind}" data-act="${action}">${sym ? icon(sym) : ''}${label}</button>`;
}

function goBtn(target, label, cls, sym = '') {
  return `<button data-go="${target}" class="${cls}">${sym ? icon(sym) : ''}${label}</button>`;
}

function heading(title) {
  return `<div class="page-top">${goBtn('home', '大厅', 'back', 'left')}<h1>${title}</h1></div>`;
}

function clearRecording() {
  recordVersion++;
  clearTimeout(recordTimer);
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  recorder = null;
  recordState = 'idle';
  if (recordUrl) URL.revokeObjectURL(recordUrl);
  recordUrl = '';
}

function clearModal() {
  silence();
  storyState = null;
  game = null;
  dialog.replaceChildren();
  if (dialog.open) dialog.close();
}

function showModal(title, html) {
  dialog.innerHTML = `<div class="modal-pad">
    <div class="modal-head">
      <h2 id="modal-title">${title}</h2>
      ${btn('close', '<span hidden>关闭</span>', 'x', 'close')}
    </div>
    ${html}
  </div>`;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('.x').setAttribute('aria-label', '关闭');
}

function tile(art, tagIcon, tag, title, desc, action) {
  return `<button class="island ${art}" ${action}>
    <div class="land-art">
      <img src="assets/${art}.webp" alt="">
      <span class="mini-tag">${icon(tagIcon)}${tag}</span>
    </div>
    <div class="land-info">
      <div><h3>${title}</h3><p>${desc}</p></div>
      <span class="circle">${icon('right')}</span>
    </div>
  </button>`;
}

// =============================================================================
// Pages
// =============================================================================

function home() {
  const starsNow = starCount();
  const ctaLabel = starsNow === wordList.length ? '再玩一关' : starsNow ? '继续闯关' : '开始闯关';
  return `<section class="hero">
    <div class="hero-copy">
      <span class="hero-tag">${icon('rocket')}小小探索家</span>
      <h1>Jason，出发啦！</h1>
      <p>和小兔星星一起，开启今天的拼音冒险。</p>
      ${btn('start', ctaLabel, 'primary', 'play')}
    </div>
  </section>
  <section>
    <div class="section-head">
      <h2 class="section-title">${icon('compass')}我的冒险岛</h2>
      ${goBtn('stars', `我的星星 · ${starsNow}`, 'chip', 'star')}
    </div>
    <div class="grid">
      ${activities.map(([art, ic, tag, title, desc, routeName]) => (
    tile(art, ic, tag, title, desc, `data-go="${routeName}"`)
  )).join('')}
    </div>
  </section>
  <section class="music-strip">
    <div class="music-mark">${icon('music')}</div>
    <div>
      <h3>拼音音乐盒</h3>
      <p class="muted">跟着旋律，唱一唱声母和韵母。</p>
    </div>
    <div class="song-choices">
      ${songs.map((s, i) => btn(`song-${i}`, s.name, 'song-btn', 'play')).join('')}
    </div>
  </section>`;
}

function levels() {
  const doneCount = completedLessonCount();
  const starsNow = starCount();
  return `${heading('拼音闯关')}
  <div class="section-head level-head">
    <p class="subhead">全部关卡已开放，任选一关拼两个字点亮星星！</p>
    <span class="chip">${icon('star')}${doneCount} / ${lessons.length} 关 · ${starsNow} / ${wordList.length} 颗星</span>
  </div>
  <div class="level-grid">
    ${lessons.map((lesson, i) => {
    const got = lessonStars(i);
    const won = got === 2;
    const statusText = won ? '已点亮 · 再玩一次' : got === 1 ? '已亮 1 颗星 · 继续' : '开始拼读';
    return `<button class="level-card" data-act="level-${i}">
        <span class="level-medal">${won ? icon('star') : icon('flag')}</span>
        <small>第 ${i + 1} 关</small>
        <strong>${lesson.title}</strong>
        <small>${statusText}</small>
      </button>`;
  }).join('')}
  </div>`;
}

function storyList() {
  return `${heading('故事森林')}
  <p class="subhead">选一本故事书，让小兔读给你听。</p>
  <div class="grid story-list">
    ${stories.map((s, i) => (
    tile(s.theme, 'book', '有声绘本', s.title, '3 页故事 · 点击收听', `data-act="story-${i}"`)
  )).join('')}
  </div>`;
}

function stars() {
  return `${heading('我的星星')}
  <div class="section-head">
    <h2 class="section-title">${icon('star')}Jason 的星星册</h2>
    <span class="chip">${starCount()} / ${wordList.length} 颗</span>
  </div>
  <div class="level-grid">
    ${lessons.map((lesson, i) => {
    const got = lessonStars(i);
    return `<div class="star-card ${got > 0 ? 'won' : ''}">
        ${icon('star')}
        <strong>${lesson.title}</strong>
        <small>${got} / 2 颗星星</small>
      </div>`;
  }).join('')}
  </div>
  <p>${goBtn('levels', '去收集星星', 'primary', 'flag')}</p>`;
}

function musicPage() {
  return `${heading('拼音儿歌')}
  <div class="song-grid">
    ${songs.map((s, i) => (
    `<button class="song-card" data-act="song-${i}">
        <span>${s.icon}</span>
        <strong>${s.name}</strong>
        <small>${s.line}</small>
      </button>`
  )).join('')}
  </div>`;
}

function song(index) {
  silence();
  const s = songs[index];
  showModal(
    s.name,
    `<iframe class="video-box" title="${s.name}" allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube-nocookie.com/embed/${s.id}?rel=0"></iframe>
    <div class="song-actions">
      <small class="muted">视频需要联网。若播放器无法打开，</small>
      <a class="external" href="https://www.youtube.com/watch?v=${s.id}" target="_blank" rel="noopener">去 YouTube 听${s.name}${icon('right')}</a>
    </div>`
  );
}

// =============================================================================
// Router
// =============================================================================

function route() {
  const routes = { home, levels, stories: storyList, stars, songs: musicPage, voice: voicePage };
  const name = location.hash.slice(1);
  page = Object.hasOwn(routes, name) ? name : 'home';
  clearModal();
  clearRecording();
  main.innerHTML = routes[page]();

  document.querySelectorAll('nav button').forEach((button) => {
    const on = button.dataset.go === page
      || (button.dataset.go === 'home' && ['stories', 'levels', 'voice'].includes(page));
    button.classList.toggle('active', on);
    if (on) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });

  window.scrollTo(0, 0);
  if (page === 'voice') say(prompts.practice);
  if (page === 'stories') say(prompts.stories);
  if (page === 'levels' && starCount() === 0) say(prompts.levels);
}

function go(target) {
  if (location.hash === `#${target}`) route();
  else location.hash = target;
}

// =============================================================================
// Pinyin Quiz Game
// =============================================================================

function startLevel(index) {
  const lesson = lessons[index];
  game = {
    i: index,
    q: completed.has(2 * index) && !completed.has(2 * index + 1) ? 1 : 0,
    stage: 0,
    won: false
  };
  showModal(
    `第 ${index + 1} 关 · ${lesson.title}`,
    `<p class="note">${lesson.hint}</p>
    <div class="demo-words">
      ${lesson.words.map((w, k) => (
      `<button class="demo" data-act="demo-${k}">
          <span>${w[4]}</span>
          <b>${w[1]} + ${w[2]} → ${w[1]}${w[2]}</b>
          <small>${icon('vol')} ${w[0]}</small>
        </button>`
    )).join('')}
    </div>
    <div class="center">${btn('quiz', '开始拼一拼', 'primary', 'play')}</div>`
  );
  say(lesson.hint);
}

function shuffled(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function currentWord() {
  return lessons[game.i].words[game.q];
}

function questionVoice() {
  const w = currentWord();
  return game.stage === 0 ? w[3] + prompts.initial : `${w[0]}。${prompts.final}`;
}

function drawQuiz() {
  const w = currentWord();
  const stage = game.stage;
  const goal = w[stage + 1];
  const lesson = lessons[game.i];
  const pool = stage === 0
    ? (lesson.initialChoices || ['m', 'b', 'p', 'l', 't', 'd'])
    : (lesson.finalChoices || ['ā', 'ù', 'ǐ', 'āo', 'í']);
  const choices = shuffled([goal, ...shuffled(pool.filter((x) => x !== goal)).slice(0, 2)]);

  showModal(
    `第 ${game.i + 1} 关 · ${lesson.title}`,
    `<div class="track"><i style="width:${(game.q * 2 + stage) * 25}%"></i></div>
    <div class="center">
      <small class="round-info">第 ${game.q + 1} 个字 / 共 2 个</small>
      <div class="focus-emoji">${w[4]}</div>
      <div class="word">${w[0]}</div>
      <p>${btn('hear', '听一听', 'soft', 'vol')}</p>
      <div class="equation pinyin">${stage ? w[1] : '?'} + ${stage ? '?' : '＿'}</div>
      <p>${stage ? `选韵母，拼成「${w[0]}」` : `先选「${w[0]}」的声母`}</p>
      <div class="choices">${choices.map((x) => btn(`pick-${x}`, x, 'choice pinyin')).join('')}</div>
      <p class="feedback" role="status"></p>
    </div>`
  );
  game.attempts = 0;
  say(questionVoice());
}

function pick(value, button) {
  if (!game || game.won) return;
  const w = currentWord();

  if (value !== w[game.stage + 1]) {
    game.attempts++;
    button.classList.add('wrong');
    const help = game.attempts >= 2;
    const feedback = dialog.querySelector('.feedback');
    feedback.textContent = help
      ? '跟着金色小星星，点一下发光的拼音。'
      : `再听听「${w[0]}」，换一个试试。`;
    if (help) {
      dialog.querySelector(`[data-act="pick-${w[game.stage + 1]}"]`).classList.add('hint');
    }
    say(prompts.again, () => say(questionVoice()));
    return;
  }

  if (game.stage === 0) {
    game.stage = 1;
    drawQuiz();
    return;
  }

  game.won = true;
  const wordId = game.i * 2 + game.q;
  if (!completed.has(wordId)) {
    completed.add(wordId);
    saveProgress();
  }

  const end = game.q === 1;
  const allDone = starCount() === wordList.length;
  const final = end && (allDone || game.i === lessons.length - 1);

  showModal(
    allDone && end ? '拼音冒险完成！' : end ? '这一关点亮啦！' : '拼对啦！',
    `<div class="center">
      <div class="success-art">${end ? '🌟 🌟' : '🌟'}</div>
      <p class="big-pin pinyin">${w[1]} + ${w[2]} = ${w[1]}${w[2]}</p>
      <p>${w[4]} ${w[0]}</p>
      <p class="note">${end ? '两个音节都拼对了！' : '再拼一个，就能点亮这一关。'}</p>
      <div class="row">
        ${btn('hear-word', '听范读', 'soft', 'vol')}
        ${btn('advance', final ? '看我的星星' : end ? '进入下一关' : '拼下一个', 'primary', 'right')}
      </div>
    </div>`
  );

  main.innerHTML = page === 'levels' ? levels() : home();
  say(allDone && end ? prompts.finish : end ? prompts.success : prompts.correct);
}

// =============================================================================
// Storybooks
// =============================================================================

function openStory(index) {
  storyState = { i: index, n: 0, playing: !muted };
  drawStory();
  if (!muted) readStory();
}

function drawStory() {
  const { i, n, playing } = storyState;
  const story = stories[i];
  const pageData = story.pages[n];
  showModal(
    story.title,
    `<div class="story-cover"><img src="assets/${story.theme}.webp" alt=""></div>
    <small class="round-info">${n + 1} / ${story.pages.length} 页</small>
    <h3>${pageData[0]}</h3>
    <p class="story-text">${pageData[1]}</p>
    <div class="story-controls">
      ${n ? btn('prev-page', '上一页', 'soft', 'left') : '<span></span>'}
      ${btn('narrate', playing ? '暂停' : '听这一页', 'soft', playing ? 'pause' : 'vol')}
      ${btn('next-page', n === 2 ? '听完了' : '下一页', 'next', n === 2 ? 'check' : 'right')}
    </div>`
  );
}

function readStory() {
  const current = storyState;
  function quiet() {
    if (current === storyState) {
      current.playing = false;
      drawStory();
    }
  }
  say(
    stories[current.i].pages[current.n][1],
    () => {
      if (current !== storyState) return;
      if (current.n < 2) {
        current.n++;
        drawStory();
        readStory();
      } else {
        quiet();
      }
    },
    quiet
  );
}

// =============================================================================
// Voice Practice (Echo Valley)
// =============================================================================

function voicePage() {
  const w = wordList[voiceIndex];
  const lessonIndex = Math.floor(voiceIndex / 2);
  const lessonPicker = `<label class="practice-lesson">选择关卡
    <select id="practice-lesson">
      ${lessons.map((lesson, i) => (
    `<option value="${i}"${i === lessonIndex ? ' selected' : ''}>第 ${i + 1} 关 · ${lesson.title}</option>`
  )).join('')}
    </select>
  </label>`;
  const navRow = `<div class="voice-nav">
    ${btn('word-prev', '上一个', 'soft', 'left')}
    <div class="voice-tabs" aria-label="选择练习字">
      ${lessons[lessonIndex].words.map((v, i) => (
    btn(`word-${lessonIndex * 2 + i}`, v[0], lessonIndex * 2 + i === voiceIndex ? 'active' : '')
  )).join('')}
    </div>
    ${btn('word-next', '下一个', 'soft', 'right')}
  </div>`;

  return `${heading('回声山谷')}
  <div class="panel center voice-panel">
    <span class="round-info">第 ${lessonIndex + 1} 关 · 跟读小练习 ${voiceIndex + 1} / ${wordList.length}</span>
    <div class="focus-emoji">${w[4]}</div>
    <div class="big-pin pinyin">${w[1]}${w[2]}</div>
    <div class="word">${w[0]}</div>
    <p class="note">先听小兔读，再录下自己的声音。</p>
    <div id="voice-controls"></div>
    ${lessonPicker}
    ${navRow}
  </div>`;
}

function voiceControls(message = '') {
  const box = $('#voice-controls');
  if (!box) return;
  const busy = recordState === 'request';
  const live = recordState === 'record';
  const micLabel = live ? '结束录音' : busy ? '等待麦克风…' : recordUrl ? '再录一次' : '开始录音';
  const replayBtn = recordUrl && !busy && !live ? btn('replay', '听我的声音', 'next', 'play') : '';
  const statusText = message || (live ? '正在录音，读完点结束。' : '录音仅供本次回听。');

  box.innerHTML = `<div class="row">
    ${btn('sample', '听范读', 'soft', 'vol')}
    <button class="primary mic ${live ? 'recording' : ''}" data-act="record" ${busy ? 'disabled' : ''}>
      ${icon('mic')}${micLabel}
    </button>
    ${replayBtn}
  </div>
  <div class="feedback" role="status">${statusText}</div>`;
}

async function record() {
  if (recordState === 'record') {
    if (recorder?.state === 'recording') recorder.stop();
    return;
  }
  if (recordState === 'request') return;

  silence();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    voiceControls('这里无法录音。请在本机浏览器中打开游戏，或先跟着范读练习。');
    return;
  }

  const version = ++recordVersion;
  recordState = 'request';
  voiceControls();

  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (version !== recordVersion) {
      mic.getTracks().forEach((track) => track.stop());
      return;
    }

    stream = mic;
    const mediaRecorder = new MediaRecorder(mic);
    const chunks = [];
    recorder = mediaRecorder;

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };

    mediaRecorder.onstop = () => {
      mic.getTracks().forEach((track) => track.stop());
      if (version !== recordVersion) return;
      clearTimeout(recordTimer);
      recorder = null;
      stream = null;
      recordState = 'idle';
      if (!chunks.length) {
        voiceControls('没有录到声音，再试一次吧。');
        return;
      }
      if (recordUrl) URL.revokeObjectURL(recordUrl);
      recordUrl = URL.createObjectURL(new Blob(chunks, { type: mediaRecorder.mimeType }));
      voiceControls('录好了！点播放听一听。');
      say(prompts.recorded);
    };

    mediaRecorder.onerror = () => {
      if (version === recordVersion) {
        clearRecording();
        voiceControls('录音中断了，可以再试一次。');
      }
    };

    mediaRecorder.start();
    recordState = 'record';
    voiceControls();
    recordTimer = setTimeout(() => {
      if (mediaRecorder.state === 'recording') mediaRecorder.stop();
    }, 8000);
  } catch (err) {
    if (version !== recordVersion) return;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    recorder = null;
    recordState = 'idle';
    voiceControls(
      err.name === 'NotAllowedError'
        ? '麦克风还没开启，可以请大人帮忙，也可以先跟读。'
        : '没有找到可用的麦克风，先点范读跟着读吧。'
    );
  }
}

function selectPracticeWord(index) {
  clearRecording();
  voiceIndex = index;
  main.innerHTML = voicePage();
  voiceControls();
  say(wordList[index][3]);
}

// =============================================================================
// Event Listeners & Boot
// =============================================================================

main.addEventListener('change', (event) => {
  if (event.target.id === 'practice-lesson') {
    selectPracticeWord(Number(event.target.value) * 2);
    $('#practice-lesson').focus();
  }
});

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;

  if (button.id === 'voice-mode') {
    localTtsEnabled = !localTtsEnabled;
    retrySpeechAfter = 0;
    save('local-tts', localTtsEnabled ? '1' : '0');
    voiceBadge();
    toast(localTtsEnabled ? '已开启本地模型实时语音' : '已切换到极速离线 AI 范读');
    return;
  }

  if (button.id === 'sound') {
    soundControl();
    return;
  }

  if (button.dataset.go) {
    go(button.dataset.go);
    return;
  }

  const action = button.dataset.act;
  if (!action) return;

  if (action === 'close') {
    clearModal();
    return;
  }

  if (action === 'start') {
    const next = nextUnfinishedLesson();
    if (next < 0) go('levels');
    else startLevel(next);
    return;
  }

  if (action.startsWith('level-')) {
    startLevel(Number(action.slice(6)));
    return;
  }

  if (action.startsWith('demo-') && game) {
    audible();
    const w = lessons[game.i].words[Number(action.slice(5))];
    const fin = referenceSounds[w[2]];
    say(`声母${referenceSounds[w[1]]}${fin ? `，韵母${fin}` : ''}，拼起来读，${w[0]}。`);
    return;
  }

  if (action === 'quiz') {
    drawQuiz();
    return;
  }

  if (action === 'hear') {
    audible();
    say(questionVoice());
    return;
  }

  if (action.startsWith('pick-')) {
    pick(action.slice(5), button);
    return;
  }

  if (action === 'hear-word') {
    audible();
    say(currentWord()[3]);
    return;
  }

  if (action === 'advance') {
    if (!game?.won) return;
    if (!game.q) {
      game.q++;
      game.stage = 0;
      game.won = false;
      drawQuiz();
    } else if (game.i < lessons.length - 1) {
      startLevel(game.i + 1);
    } else {
      clearModal();
      go('stars');
    }
    return;
  }

  if (action.startsWith('story-')) {
    openStory(Number(action.slice(6)));
    return;
  }

  if (action === 'narrate') {
    if (storyState.playing) {
      silence();
      storyState.playing = false;
      drawStory();
    } else {
      audible();
      storyState.playing = true;
      drawStory();
      readStory();
    }
    return;
  }

  if (action === 'next-page' || action === 'prev-page') {
    silence();
    storyState.n += action === 'prev-page' ? -1 : 1;
    if (storyState.n > 2) {
      clearModal();
      return;
    }
    storyState.playing = !muted;
    drawStory();
    if (!muted) readStory();
    return;
  }

  if (action.startsWith('song-')) {
    song(Number(action.slice(5)));
    return;
  }

  if (action === 'word-prev') {
    selectPracticeWord((voiceIndex + wordList.length - 1) % wordList.length);
    return;
  }

  if (action === 'word-next') {
    selectPracticeWord((voiceIndex + 1) % wordList.length);
    return;
  }

  if (action.startsWith('word-')) {
    selectPracticeWord(Number(action.slice(5)));
    return;
  }

  if (action === 'record') {
    record();
    return;
  }

  if (action === 'sample') {
    if (recordState !== 'idle') {
      clearRecording();
      voiceControls();
    }
    audible();
    say(wordList[voiceIndex][3]);
    return;
  }

  if (action === 'replay' && recordUrl) {
    audible();
    silence();
    playAudio(recordUrl, null, () => voiceControls('回放失败，请再录一次。'));
  }
});

dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  clearModal();
});

dialog.addEventListener('click', (event) => {
  if (event.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
      clearModal();
    }
  }
});

function render() {
  route();
  if (page === 'voice') voiceControls();
}

window.addEventListener('hashchange', render);
window.addEventListener('pagehide', () => {
  silence();
  clearRecording();
});

soundButton();
render();
