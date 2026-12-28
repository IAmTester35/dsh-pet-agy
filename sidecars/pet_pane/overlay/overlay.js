/**
 * AGY Pet Floating Overlay Renderer
 * Transparent VP9-alpha pet anchored to Antigravity Desktop window.
 * Automatically pauses video decoding, rAF, and state polling when hidden.
 */
(() => {
  const ASPECT = 9 / 16;
  const POLL_MS = 500;
  const AUTO_SLEEP_IDLE_MS = 10 * 60 * 1000;
  const api = window.agyOverlay;

  const $ = (id) => document.getElementById(id);
  const elStage = $('pet-stage');
  const elVisual = $('pet-visual');
  const elHit = $('hit-box');
  const elBubble = $('bubble');
  const videos = [$('vid-a'), $('vid-b')];

  let activeVidIdx = 0;
  let cfg = null;
  let petWidth = 240;
  let followAgent = true;
  let soundEnabled = false;
  let autoSleepEnabled = true;
  let longTaskChimeEnabled = true;
  let personality = 'cute'; // 'cute' | 'roast' | 'silent'
  let lastActivityAt = Date.now();
  let autoSleepTimer = null;
  let audioCtx = null;
  let facing = 1;
  let currentMode = 'auto';
  let activeSleepSet = null;
  let lastHookSeq = 0;
  let workDecayTimer = null;
  let bubbleTimer = null;
  let pollTimer = null;
  let rafId = null;
  let lastTickTs = 0;
  let isOverlayVisible = true;
  let playToken = 0;
  let currentClipName = '';
  let currentClipLoop = false;
  let pendingLoadVid = null;
  let pendingLoadHandler = null;
  let clickAudio = null;
  let movePlan = null; // { vx, startAt, endAt }
  let squashUntil = 0;

  // Drag tracking
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let samples = [];

  const pick = (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

  const ROAST_TEXTS = {
    greeting: [
      'Lại mở máy fix bug cũ hả ông?',
      'Chào dev! Hôm nay nhớ đừng push thẳng lên main nhé~',
    ],
    thinking: [
      'Đợi xíu, đang gỡ mớ mì tôm của ông…',
      'Để coi ai viết đoạn này mà rối dữ vậy…',
      'Đang suy nghĩ cách cứu ca này…',
    ],
    coding: [
      'Sửa 1 bug, đẻ 2 bug mới nè~',
      'Đang gõ lại cho sạch mắt chút…',
      'Chạm vào file này là hồi hộp nha~',
    ],
    research: [
      'Đang đọc lại code cũ xem hồi xưa ông nghĩ gì…',
      'Đang lục tài liệu, đỡ hơn đoán mò ha~',
      'Ghi chép lại kẻo lát quên sạch…',
    ],
    testing: [
      'Chạy test rồi đó, cầu nguyện đi!',
      'Đang build… chuẩn bị tinh thần thấy màu đỏ chưa?',
    ],
    git: [
      'Lại Git nữa, đừng force-push nhầm nhánh nha!',
      'Đang dọn Git, mong là không có conflict…',
    ],
    terminal: [
      'Đang bấm terminal lạch cạch nè…',
      'Chạy lệnh rồi, đừng bấm Ctrl+C vội nha~',
    ],
    working: [
      'Đang cày thay ông đây, ngồi im xem đi~',
      'Đợi xíu, làm nhanh hơn ông gõ rồi đó!',
    ],
    result: [
      'Xong 1 bước, chưa nổ gì cả~',
      'Ổn áp rồi, đi tiếp thôi!',
    ],
    waiting: [
      'Bấm xác nhận đi ông, tui chờ mỏi chân rồi!',
      'Đọc kỹ rồi hãy bấm đồng ý nha~',
    ],
    celebrate: [
      'Xong rồi, nhớ git commit kẻo bay màu!',
      'Ngon lành! Đừng táy máy sửa thêm nữa nha~',
    ],
    celebrate_brief: [
      'Xanh rồi đó, đẩy prod luôn hay gì?',
      'Ơ kìa test xanh lè, không phải mơ đâu!',
    ],
    rage: [
      'Đỏ lòm kìa, đừng bảo trên máy em vẫn chạy nha!',
      'Test gãy rồi! Ai bảo không viết unit test sớm!',
    ],
    error: [
      'Toang rồi ông giáo ơi, xem lỗi đi!',
      'Bị lỗi kìa, bình tĩnh hít sâu rồi debug~',
    ],
    clicks: [
      'Lo code đi, chọc hoài deadline tới nơi!',
      'Chọc tui không fix được bug đâu nha~',
      'Rảnh tay thì viết thêm test đi ông!',
      'Đừng đổ lỗi cho AI, chọc tui hoài vậy?',
    ],
    impact: [
      'Ném mạnh thế, stress vì bug hả?!',
      'Ái da! Đừng trút giận lên bé chứ!',
    ],
    yawn: [
      'Chủ nhân đi uống trà sữa bỏ tui ở đây à… ngủ luôn.',
      'Ngáp… không thấy gõ phím nữa, tui ngủ trước đây~',
    ],
    sleepStart: [
      'Thôi đi ngủ, code tự chạy được thì chạy~',
      'Tắt não đi ngủ đây, đừng gọi lúc đang bug nha.',
    ],
    sleepEnd: [
      'Dậy rồi dậy rồi, lại tới giờ gánh team!',
      'Ngủ chưa đã nữa, có bug gì khẩn cấp à?',
    ],
    canceled: [
      'Dừng thì dừng, tưởng gì căng~',
    ],
  };

  function resolveText(key, cuteFallback, durationSec = 0) {
    if (personality === 'silent') return '';
    if (personality === 'roast') {
      const picked = pick(ROAST_TEXTS[key]);
      if (picked) {
        return key === 'celebrate' && durationSec >= 20 ? `${picked} (${durationSec}s)` : picked;
      }
    }
    return cuteFallback || '';
  }

  function setPetSize(w) {
    petWidth = Math.max(140, Math.min(460, Math.round(w)));
    elStage.style.width = `${petWidth}px`;
    elStage.style.height = `${Math.round(petWidth * ASPECT)}px`;
  }

  function showBubble(text, ms = 4500, force = false) {
    clearTimeout(bubbleTimer);
    if (!text || (personality === 'silent' && !force)) {
      elBubble.classList.add('hidden');
      return;
    }
    elBubble.textContent = text;
    elBubble.classList.remove('hidden');
    if (ms > 0) {
      bubbleTimer = setTimeout(() => elBubble.classList.add('hidden'), ms);
    }
  }

  function playClickSound() {
    if (!soundEnabled || !cfg?.hasClickSound) return;
    try {
      if (!clickAudio) {
        clickAudio = new Audio('/api/sound');
        clickAudio.volume = 0.45;
      }
      clickAudio.currentTime = 0;
      clickAudio.play().catch(() => {});
    } catch {}
  }

  function playCompletionChime(isError = false) {
    if (!longTaskChimeEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const now = audioCtx.currentTime;
      const notes = isError ? [440, 330] : [587.33, 880];
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.065, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.24);
      });
    } catch {}
  }

  function touchActivity() {
    lastActivityAt = Date.now();
  }

  function resolveActionClip(actionKey, tier) {
    if (!cfg) return null;
    const map = cfg.animations.actionClips || {};
    if (actionKey && map[actionKey]) return map[actionKey];
    if (Number.isFinite(tier) && tier >= 0) return pick(cfg.animations.workStatus[tier]);
    return null;
  }

  function checkAutoSleep() {
    if (!cfg || !autoSleepEnabled || !isOverlayVisible || dragging) return;
    if (currentMode !== 'auto') return;
    if (!cfg.animations.sleep.length) return;
    if (Date.now() - lastActivityAt < AUTO_SLEEP_IDLE_MS) return;

    const yawnClip = cfg.animations.actionClips?.yawn;
    if (yawnClip) {
      currentMode = 'yawn-sleep';
      movePlan = null;
      showBubble(resolveText('yawn', 'Ngáp… rảnh quá, bé đi chợp mắt xíu nha~'), 4200);
      playClip(yawnClip, {
        onEnded: () => {
          if (currentMode === 'yawn-sleep') {
            enterSleep();
          }
        },
      });
    } else {
      enterSleep();
    }
  }

  function renderVisualTransform(now = performance.now()) {
    let sx = facing;
    let sy = 1;
    if (now < squashUntil) {
      const p = 1 - (squashUntil - now) / 260;
      const wave = Math.sin(p * Math.PI * 2) * (1 - p);
      sx = facing * (1 + wave * 0.14);
      sy = 1 - wave * 0.12;
    }
    elVisual.style.transform = `scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
  }

  function stopRaf() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  // Run rAF ONLY while a squash bounce or walking movement is active (0% idle rAF CPU)
  function ensureRaf() {
    if (rafId !== null || !isOverlayVisible) return;
    lastTickTs = performance.now();
    const step = (now) => {
      rafId = null;
      if (!isOverlayVisible) return;
      const dt = Math.min(0.05, (now - lastTickTs) / 1000);
      lastTickTs = now;

      const squashing = now < squashUntil;
      const moving = Boolean(movePlan && !dragging && now <= movePlan.endAt);

      renderVisualTransform(now);
      if (moving && now >= movePlan.startAt) {
        api?.nudgeX(movePlan.vx * dt);
      }

      if (squashing || moving) {
        rafId = requestAnimationFrame(step);
      } else {
        renderVisualTransform(now + 1000);
      }
    };
    rafId = requestAnimationFrame(step);
  }

  function setPolling(enabled) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (enabled) {
      pollAgentState();
      pollTimer = setInterval(pollAgentState, POLL_MS);
    }
  }

  function setOverlayVisibility(visible) {
    isOverlayVisible = Boolean(visible);
    if (!isOverlayVisible) {
      stopRaf();
      setPolling(false);
      for (const v of videos) {
        try { v.pause(); } catch {}
      }
    } else {
      const activeVid = videos[activeVidIdx];
      if (activeVid && activeVid.src) {
        activeVid.play().catch(() => {});
      }
      setPolling(true);
      if (movePlan || performance.now() < squashUntil) {
        ensureRaf();
      }
    }
  }

  function playClip(name, { loop = false, noMirror = false, onEnded = null } = {}) {
    if (!name) return;
    if (loop && currentClipLoop && currentClipName === name) return;
    const token = ++playToken;
    if (pendingLoadVid && pendingLoadHandler) {
      pendingLoadVid.removeEventListener('loadeddata', pendingLoadHandler);
      pendingLoadVid = null;
      pendingLoadHandler = null;
    }
    currentClipName = name;
    currentClipLoop = Boolean(loop);
    if (noMirror) {
      facing = 1;
      renderVisualTransform();
    }

    const nextIdx = 1 - activeVidIdx;
    const nextVid = videos[nextIdx];
    const prevVid = videos[activeVidIdx];

    nextVid.onended = null;
    nextVid.onerror = null;
    nextVid.loop = loop;
    nextVid.pause();
    nextVid.src = `/api/webm?name=${encodeURIComponent(name)}`;

    const swapIn = () => {
      if (pendingLoadVid === nextVid) {
        pendingLoadVid = null;
        pendingLoadHandler = null;
      }
      if (token !== playToken) return;
      nextVid.currentTime = 0;
      if (isOverlayVisible) {
        nextVid.play().catch(() => {});
      }
      nextVid.classList.add('active');
      prevVid.classList.remove('active');
      setTimeout(() => {
        if (activeVidIdx === nextIdx) prevVid.pause();
      }, 110);
      activeVidIdx = nextIdx;
      nextVid.onended = () => {
        if (token !== playToken || loop) return;
        currentClipLoop = false;
        if (onEnded) onEnded();
      };
    };

    pendingLoadVid = nextVid;
    pendingLoadHandler = swapIn;
    nextVid.addEventListener('loadeddata', swapIn, { once: true });
    nextVid.load();

    nextVid.onerror = () => {
      if (pendingLoadVid === nextVid) {
        pendingLoadVid = null;
        pendingLoadHandler = null;
      }
      if (token !== playToken) return;
      currentClipLoop = false;
      currentClipName = '';
      if (onEnded) setTimeout(onEnded, 600);
    };
  }

  function scheduleNextAuto() {
    if (!cfg) return;
    if (dragging || currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'work') return;
    currentMode = 'auto';
    movePlan = null;

    const anim = cfg.animations;
    const w = cfg.animationWeights;
    const pool = [];
    if (anim.idle.length && w.idle > 0) pool.push({ kind: 'idle', weight: w.idle });
    if (anim.turn.length && w.turn > 0) pool.push({ kind: 'turn', weight: w.turn });
    if (anim.moves.actions.length && w.move > 0) pool.push({ kind: 'move', weight: w.move });
    for (const cat of anim.categories) {
      if (cat.actions.length && cat.weight > 0) pool.push({ kind: 'cat', cat, weight: cat.weight });
    }

    if (!pool.length) {
      const fb = anim.idle[0] || anim.clicks[0];
      if (fb) playClip(fb, { loop: true });
      return;
    }

    const total = pool.reduce((s, p) => s + p.weight, 0);
    let r = Math.random() * total;
    let chosen = pool[0];
    for (const item of pool) {
      r -= item.weight;
      if (r <= 0) {
        chosen = item;
        break;
      }
    }

    if (chosen.kind === 'idle') {
      playClip(pick(anim.idle), { onEnded: scheduleNextAuto });
      return;
    }

    if (chosen.kind === 'turn') {
      playClip(pick(anim.turn), {
        onEnded: () => {
          facing = -facing;
          renderVisualTransform();
          scheduleNextAuto();
        },
      });
      return;
    }

    if (chosen.kind === 'move') {
      const act = pick(anim.moves.actions);
      const dir = facing === 1 ? -1 : 1;
      const now = performance.now();
      const lead = (act.params?.leadSec ?? anim.moves.default?.leadSec ?? 1.5) * 1000;
      movePlan = {
        vx: dir * 32,
        startAt: now + lead,
        endAt: now + lead + 4200,
      };
      ensureRaf();
      playClip(act.name, {
        onEnded: () => {
          movePlan = null;
          scheduleNextAuto();
        },
      });
      return;
    }

    if (chosen.kind === 'cat') {
      playClip(pick(chosen.cat.actions), {
        noMirror: chosen.cat.noMirror,
        onEnded: scheduleNextAuto,
      });
    }
  }

  function enterSleep() {
    if (!cfg || !cfg.animations.sleep.length) return;
    clearTimeout(workDecayTimer);
    movePlan = null;
    activeSleepSet = pick(cfg.animations.sleep);
    currentMode = 'sleep-start';
    showBubble(resolveText('sleepStart', pick(cfg.texts.sleepStart)), 4000);
    const startClip = pick(activeSleepSet.start);
    const goLoop = () => {
      if (currentMode !== 'sleep-start') return;
      currentMode = 'sleep-loop';
      playClip(pick(activeSleepSet.loop), { loop: true });
    };
    if (startClip) playClip(startClip, { onEnded: goLoop });
    else goLoop();
  }

  function wakeUp(customMsg) {
    if (!cfg) return;
    if (currentMode !== 'sleep-start' && currentMode !== 'sleep-loop') return;
    currentMode = 'sleep-end';
    showBubble(customMsg || resolveText('sleepEnd', pick(cfg.texts.sleepEnd)), 3800);
    const endClip = activeSleepSet ? pick(activeSleepSet.end) : null;
    if (endClip) {
      playClip(endClip, {
        onEnded: () => {
          currentMode = 'auto';
          scheduleNextAuto();
        },
      });
    } else {
      currentMode = 'auto';
      scheduleNextAuto();
    }
  }

  function onClickPet() {
    if (!cfg) return;
    touchActivity();
    playClickSound();
    if (currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'yawn-sleep') {
      wakeUp();
      return;
    }
    squashUntil = performance.now() + 260;
    ensureRaf();
    showBubble(resolveText('clicks', pick(cfg.texts.clicks)), 3200);
    const clip = pick(cfg.animations.clicks);
    if (clip && currentMode !== 'work') {
      currentMode = 'click';
      movePlan = null;
      playClip(clip, {
        onEnded: () => {
          currentMode = 'auto';
          scheduleNextAuto();
        },
      });
    }
  }

  function applyMcpCommand(st, ageMs) {
    if (ageMs > 15000) return;
    touchActivity();

    if (st.personality === 'cute' || st.personality === 'roast' || st.personality === 'silent') {
      personality = st.personality;
      api?.savePrefs({ personality });
      if (personality === 'silent') showBubble('');
    }

    const act = st.mcpAction || '';
    if (act === 'sleep') {
      enterSleep();
      return;
    }
    if (act === 'wake') {
      wakeUp(st.message || undefined);
      return;
    }
    if (act === 'random') {
      clearTimeout(workDecayTimer);
      currentMode = 'auto';
      scheduleNextAuto();
      return;
    }
    if (act === 'personality') {
      if (personality === 'roast') showBubble('Bật chế độ cà khịa rồi đó~', 3000);
      else if (personality === 'cute') showBubble('Bé quay lại chế độ dễ thương rồi nè~', 3000);
      return;
    }

    if (act === 'say' || act === 'anim') {
      clearTimeout(workDecayTimer);
      if (st.notifySound) playCompletionChime(st.action === 'error' || st.action === 'rage');
      if (st.message) {
        showBubble(st.message, st.durationMs || 6500, Boolean(st.forceBubble));
      }
      const clipName = st.clip || resolveActionClip(st.action, -1);
      if (clipName) {
        currentMode = 'manual';
        movePlan = null;
        playClip(clipName, {
          noMirror: Boolean(st.noMirror),
          onEnded: () => {
            currentMode = 'auto';
            scheduleNextAuto();
          },
        });
      }
    }
  }

  function applyAgentState(st) {
    if (!cfg) return;
    const ageMs = (st.serverNow || Date.now()) - (st.ts || 0);
    if (st.seq === 0 || ageMs > 120000) return;

    // Explicit MCP tool commands run even if passive hook following is paused
    if (st.source === 'mcp') {
      applyMcpCommand(st, ageMs);
      return;
    }

    if (!followAgent) return;
    const status = st.status || 'idle';

    touchActivity();

    if (status === 'greeting') {
      if (ageMs > 12000) return;
      const greetMsg = resolveText('greeting', st.message || 'Chào chủ nhân! Bé sẵn sàng rồi nè~');
      if (currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'yawn-sleep') {
        wakeUp(greetMsg);
        return;
      }
      showBubble(greetMsg, 4500);
      const wave = resolveActionClip('wave', -1) || pick(cfg.animations.clicks);
      if (wave) {
        currentMode = 'click';
        playClip(wave, {
          onEnded: () => {
            currentMode = 'auto';
            scheduleNextAuto();
          },
        });
      }
      return;
    }

    clearTimeout(workDecayTimer);
    const tier = Number(st.tier);
    const actionKey = String(st.action || '');
    const clip = resolveActionClip(actionKey, tier);
    const cuteMsg = st.message || pick(tier >= 0 ? cfg.texts.workStatus[tier] : null) || '';
    const roastKey = actionKey || (status === 'idle' ? 'canceled' : status);
    const msg = resolveText(roastKey, cuteMsg, Number(st.turnDurationSec) || 0);
    const isOngoing = status === 'thinking' || status === 'working' || status === 'result' || status === 'waiting';
    const isBriefCelebrate = actionKey === 'celebrate_brief';
    if (!isOngoing && ageMs > 12000) return;

    if (st.notifySound && ageMs < 10000) {
      playCompletionChime(status === 'error');
    }

    if (isOngoing && !isBriefCelebrate) {
      showBubble(msg, 0);
    } else if (status === 'success' || status === 'error' || isBriefCelebrate) {
      showBubble(msg, 6000);
    } else if (msg) {
      showBubble(msg, 3500);
    }

    if (clip) {
      currentMode = 'work';
      movePlan = null;
      const shouldLoop = isOngoing && !isBriefCelebrate;
      playClip(clip, {
        loop: shouldLoop,
        onEnded: () => {
          if (!shouldLoop) {
            currentMode = 'auto';
            scheduleNextAuto();
          }
        },
      });
    }

    workDecayTimer = setTimeout(() => {
      if (currentMode === 'work') {
        currentMode = 'auto';
        showBubble('');
        scheduleNextAuto();
      }
    }, isOngoing && !isBriefCelebrate ? 90000 : 8000);
  }

  async function pollAgentState() {
    if (!isOverlayVisible) return;
    try {
      const res = await fetch(`/api/state?since=${lastHookSeq}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.unchanged) return;
      lastHookSeq = data.seq || 0;
      applyAgentState(data);
    } catch {}
  }

  // Click-through control: capture mouse ONLY inside hit-box
  elHit.addEventListener('mouseenter', () => {
    api?.setIgnoreMouse(false);
  });
  elHit.addEventListener('mouseleave', () => {
    if (!dragging) api?.setIgnoreMouse(true);
  });

  // Drag & click on hit-box
  elHit.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    if (e.button !== 0) return;
    elHit.setPointerCapture(e.pointerId);
    dragging = true;
    moved = false;
    startX = e.screenX;
    startY = e.screenY;
    samples = [{ x: e.screenX, y: e.screenY, t: performance.now() }];
    movePlan = null;
    elHit.classList.add('dragging');
    api?.startDrag(e.screenX, e.screenY);
  });

  elHit.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.screenX - startX;
    const dy = e.screenY - startY;
    if (!moved && Math.hypot(dx, dy) > 6) {
      moved = true;
      if (cfg?.animations.drag.length) {
        currentMode = 'drag';
        playClip(pick(cfg.animations.drag), { loop: true });
      }
    }
    if (moved) {
      api?.moveDrag(e.screenX, e.screenY);
    }
    samples.push({ x: e.screenX, y: e.screenY, t: performance.now() });
    if (samples.length > 6) samples.shift();
  });

  function finishDrag(e) {
    if (!dragging) return;
    dragging = false;
    elHit.classList.remove('dragging');
    try { elHit.releasePointerCapture(e.pointerId); } catch {}

    if (!moved) {
      api?.endDrag(0, 0);
      onClickPet();
      return;
    }

    const now = performance.now();
    const recent = samples.filter((s) => now - s.t < 110);
    let vx = 0;
    let vy = 0;
    if (recent.length >= 2) {
      const a = recent[0];
      const b = recent[recent.length - 1];
      const dt = Math.max(0.016, (b.t - a.t) / 1000);
      vx = ((b.x - a.x) / dt) * 0.85;
      vy = ((b.y - a.y) / dt) * 0.85;
    }
    api?.endDrag(vx, vy);
    if (currentMode === 'drag') {
      currentMode = 'auto';
      scheduleNextAuto();
    }
  }

  elHit.addEventListener('pointerup', finishDrag);
  elHit.addEventListener('pointercancel', finishDrag);

  elHit.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    touchActivity();
    api?.openMenu({
      sleeping: currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'yawn-sleep',
      followAgent,
      soundEnabled,
      autoSleepEnabled,
      longTaskChimeEnabled,
      personality,
    });
  });

  // Ctrl + scroll wheel directly over the pet to resize smoothly (160–460px)
  elHit.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 15 : -15;
    const next = Math.max(140, Math.min(460, petWidth + delta));
    if (next !== petWidth) {
      setPetSize(next);
      api?.setSize(next);
    }
  }, { passive: false });

  // Commands from Electron main process (menu + visibility pause/resume)
  api?.onCommand((cmd) => {
    if (!cmd) return;
    if (cmd.type === 'visibility') {
      setOverlayVisibility(cmd.visible);
      return;
    }
    if (cmd.type === 'init-prefs' && cmd.prefs) {
      if (Number.isFinite(Number(cmd.prefs.petWidth))) setPetSize(Number(cmd.prefs.petWidth));
      if (typeof cmd.prefs.followAgent === 'boolean') followAgent = cmd.prefs.followAgent;
      if (typeof cmd.prefs.soundEnabled === 'boolean') soundEnabled = cmd.prefs.soundEnabled;
      if (typeof cmd.prefs.autoSleepEnabled === 'boolean') autoSleepEnabled = cmd.prefs.autoSleepEnabled;
      if (typeof cmd.prefs.longTaskChimeEnabled === 'boolean') longTaskChimeEnabled = cmd.prefs.longTaskChimeEnabled;
      if (cmd.prefs.personality === 'cute' || cmd.prefs.personality === 'roast' || cmd.prefs.personality === 'silent') {
        personality = cmd.prefs.personality;
        if (personality === 'silent') showBubble('');
      }
      return;
    }
    if (!cfg) return;
    touchActivity();
    if (cmd.type === 'resize' && cmd.petWidth) {
      setPetSize(cmd.petWidth);
    } else if (cmd.type === 'random') {
      clearTimeout(workDecayTimer);
      currentMode = 'auto';
      scheduleNextAuto();
    } else if (cmd.type === 'play' && cmd.clip) {
      clearTimeout(workDecayTimer);
      currentMode = 'manual';
      movePlan = null;
      playClip(cmd.clip, {
        noMirror: Boolean(cmd.noMirror),
        onEnded: () => {
          currentMode = 'auto';
          scheduleNextAuto();
        },
      });
    } else if (cmd.type === 'test-status') {
      applyAgentState({
        seq: ++lastHookSeq,
        ts: Date.now(),
        serverNow: Date.now(),
        status: cmd.status,
        tier: cmd.tier,
        action: cmd.action || '',
        notifySound: Boolean(cmd.notifySound),
        message: cmd.message,
      });
    } else if (cmd.type === 'toggle-sleep') {
      if (currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'yawn-sleep') wakeUp();
      else enterSleep();
    } else if (cmd.type === 'set-personality') {
      const next = cmd.personality;
      if (next === 'cute' || next === 'roast' || next === 'silent') {
        personality = next;
        api?.savePrefs({ personality });
        if (personality === 'silent') {
          showBubble('');
        } else if (personality === 'roast') {
          showBubble('Bật chế độ cà khịa rồi đó, chuẩn bị tinh thần đi dev~', 3200);
        } else {
          showBubble('Bé quay lại chế độ dễ thương rồi nè~', 3000);
        }
      }
    } else if (cmd.type === 'toggle-follow') {
      followAgent = !followAgent;
      api?.savePrefs({ followAgent });
      if (!followAgent && currentMode === 'work') {
        clearTimeout(workDecayTimer);
        currentMode = 'auto';
        showBubble('Đã tạm tắt theo dõi Agent~', 2500);
        scheduleNextAuto();
      } else if (followAgent) {
        showBubble('Đã bật theo dõi Agent nè!', 2500);
      }
    } else if (cmd.type === 'toggle-autosleep') {
      autoSleepEnabled = !autoSleepEnabled;
      api?.savePrefs({ autoSleepEnabled });
      showBubble(autoSleepEnabled ? 'Đã bật tự ngủ sau 10 phút rảnh~' : 'Đã tắt tự ngủ khi rảnh~', 2600);
    } else if (cmd.type === 'toggle-chime') {
      longTaskChimeEnabled = !longTaskChimeEnabled;
      api?.savePrefs({ longTaskChimeEnabled });
      if (longTaskChimeEnabled) playCompletionChime(false);
      showBubble(longTaskChimeEnabled ? 'Đã bật báo âm khi xong task dài!' : 'Đã tắt báo âm xong task dài~', 2600);
    } else if (cmd.type === 'toggle-sound') {
      soundEnabled = !soundEnabled;
      api?.savePrefs({ soundEnabled });
      if (soundEnabled) playClickSound();
    }
  });

  api?.onBoundsEvent((ev) => {
    if (!ev || !cfg) return;
    if (ev.type === 'impact' && cfg.animations.impacts.length && currentMode !== 'work') {
      currentMode = 'impact';
      movePlan = null;
      showBubble(resolveText('impact', 'Ái da… đụng tường rồi!'), 2400);
      playClip(pick(cfg.animations.impacts), {
        onEnded: () => {
          currentMode = 'auto';
          scheduleNextAuto();
        },
      });
    } else if (ev.type === 'wall-x' && movePlan) {
      movePlan.vx = ev.hitRight ? -Math.abs(movePlan.vx) : Math.abs(movePlan.vx);
      facing = movePlan.vx < 0 ? 1 : -1;
      renderVisualTransform();
    }
  });

  async function boot() {
    setPetSize(petWidth);
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      cfg = await res.json();
    } catch {
      return;
    }
    if (!cfg || cfg.clipCount === 0) return;
    scheduleNextAuto();
    setPolling(true);
    autoSleepTimer = setInterval(checkAutoSleep, 15_000);
  }

  boot();
})();
