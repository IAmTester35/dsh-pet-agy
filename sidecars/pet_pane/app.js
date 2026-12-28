/**
 * AGY Pet Side Pane Frontend
 * Interactive VP9-alpha desktop pet living inside Antigravity Desktop's Side Pane.
 */
(() => {
  const ASPECT = 9 / 16;
  const FLOOR_OFFSET = 18;
  const POLL_MS = 450;

  const $ = (id) => document.getElementById(id);

  const elStage = $('stage');
  const elActor = $('pet-actor');
  const elVisual = $('pet-visual');
  const elShadow = $('pet-shadow');
  const elBubble = $('bubble');
  const elPetName = $('pet-name');
  const elClipBadge = $('clip-badge');
  const elStatusDot = $('status-dot');
  const elStatusLabel = $('status-label');
  const elAnimLabel = $('anim-label');
  const elEmptyNotice = $('empty-notice');
  const elDrawer = $('drawer');
  const elCatTabs = $('cat-tabs');
  const elActionGrid = $('action-grid');
  const elSizeSlider = $('size-slider');
  const elSizeVal = $('size-val');
  const btnOverlay = $('btn-overlay');
  const btnFollow = $('btn-follow');
  const btnSleep = $('btn-sleep');
  const btnSound = $('btn-sound');
  const btnDrawer = $('btn-drawer');
  const btnDrawerClose = $('btn-drawer-close');
  const btnRandom = $('btn-random');
  const btnReset = $('btn-reset');

  const videos = [$('vid-a'), $('vid-b')];
  let activeVidIdx = 0;

  let cfg = null;
  let followAgent = true;
  let soundEnabled = false;
  let petWidth = 270;
  let petHeight = Math.round(petWidth * ASPECT);
  let activeDrawerTab = '';
  let currentClip = '';
  let currentMode = 'auto'; // auto | work | sleep-start | sleep-loop | sleep-end | drag | click | impact | manual
  let activeSleepSet = null;
  let lastHookSeq = 0;
  let workDecayTimer = null;
  let bubbleTimer = null;
  let movePlan = null; // { vx, startAt, endAt }
  let playToken = 0;
  let currentClipLoop = false;
  let pendingLoadVid = null;
  let pendingLoadHandler = null;
  let clickAudio = null;

  // Physics & Transform state
  const phys = {
    x: 40,
    y: 120,
    vx: 0,
    vy: 0,
    facing: 1, // 1 = default (left/front), -1 = mirrored
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOffX: 0,
    dragOffY: 0,
    movedDuringDrag: false,
    samples: [],
    squashUntil: 0,
    squashKind: '',
  };

  const STATUS_META = {
    idle: { label: 'Đang chờ chủ nhân', dot: 'idle' },
    greeting: { label: 'Chào buổi làm việc!', dot: 'success' },
    thinking: { label: 'Agent đang suy nghĩ…', dot: 'thinking' },
    working: { label: 'Agent đang chạy tool…', dot: 'working' },
    result: { label: 'Đã xong một bước', dot: 'result' },
    waiting: { label: 'Chờ chủ nhân xác nhận', dot: 'waiting' },
    success: { label: 'Hoàn thành xuất sắc!', dot: 'success' },
    error: { label: 'Bước vừa rồi gặp lỗi', dot: 'error' },
    sleep: { label: 'Đang ngủ khò khò…', dot: 'sleep' },
  };

  const pick = (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

  function stageBounds() {
    const rect = elStage.getBoundingClientRect();
    const w = Math.max(rect.width || 340, petWidth + 16);
    const h = Math.max(rect.height || 300, petHeight + FLOOR_OFFSET + 20);
    return {
      w,
      h,
      minX: 6,
      maxX: Math.max(6, w - petWidth - 6),
      minY: 16,
      floorY: Math.max(16, h - petHeight - FLOOR_OFFSET),
    };
  }

  function applySize(w, recenter = false) {
    petWidth = Math.max(140, Math.min(460, Math.round(w)));
    petHeight = Math.round(petWidth * ASPECT);
    elActor.style.width = `${petWidth}px`;
    elActor.style.height = `${petHeight}px`;
    elSizeVal.textContent = `${petWidth}px`;
    const b = stageBounds();
    if (recenter) {
      phys.x = Math.round((b.w - petWidth) / 2);
      phys.y = b.floorY;
    } else {
      phys.x = Math.max(b.minX, Math.min(b.maxX, phys.x));
      phys.y = Math.max(b.minY, Math.min(b.floorY, phys.y));
    }
    renderTransform();
  }

  function setStatusPill(key, customText) {
    const meta = STATUS_META[key] || STATUS_META.idle;
    elStatusDot.className = `status-dot ${meta.dot}`;
    elStatusLabel.textContent = customText || meta.label;
  }

  function showBubble(text, ms = 4800) {
    clearTimeout(bubbleTimer);
    if (!text) {
      elBubble.classList.add('hidden');
      return;
    }
    elBubble.textContent = text;
    elBubble.classList.remove('hidden');
    if (ms > 0) {
      bubbleTimer = setTimeout(() => {
        elBubble.classList.add('hidden');
      }, ms);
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
    } catch {
      // ignore autoplay issues
    }
  }

  function clipUrl(name) {
    return `/api/webm?name=${encodeURIComponent(name)}`;
  }

  function highlightActiveChip() {
    for (const btn of elActionGrid.querySelectorAll('.action-chip')) {
      btn.classList.toggle('active', btn.dataset.clip === currentClip);
    }
  }

  /**
   * Seamless dual-video swap so switching WebM clips never flashes black/empty.
   */
  function playClip(name, { loop = false, noMirror = false, onEnded = null } = {}) {
    if (!name) return;
    if (loop && currentClipLoop && currentClip === name) return;
    const token = ++playToken;
    if (pendingLoadVid && pendingLoadHandler) {
      pendingLoadVid.removeEventListener('loadeddata', pendingLoadHandler);
      pendingLoadVid = null;
      pendingLoadHandler = null;
    }
    currentClip = name;
    currentClipLoop = Boolean(loop);
    if (noMirror) {
      phys.facing = 1;
    }
    elAnimLabel.textContent = name;
    highlightActiveChip();

    const nextIdx = 1 - activeVidIdx;
    const nextVid = videos[nextIdx];
    const prevVid = videos[activeVidIdx];

    nextVid.onended = null;
    nextVid.onerror = null;
    nextVid.loop = loop;
    nextVid.pause();
    nextVid.src = clipUrl(name);

    const swapIn = () => {
      if (pendingLoadVid === nextVid) {
        pendingLoadVid = null;
        pendingLoadHandler = null;
      }
      if (token !== playToken) return;
      nextVid.currentTime = 0;
      nextVid.play().catch(() => {});
      nextVid.classList.add('active');
      prevVid.classList.remove('active');
      setTimeout(() => {
        if (activeVidIdx === nextIdx) {
          prevVid.pause();
        }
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
      currentClip = '';
      if (onEnded) setTimeout(onEnded, 500);
    };
  }

  function isNoMirrorClip(name) {
    if (!cfg) return false;
    for (const cat of cfg.animations.categories) {
      if (cat.noMirror && cat.actions.includes(name)) return true;
    }
    return false;
  }

  function scheduleNextAuto() {
    if (!cfg) return;
    if (phys.dragging || currentMode === 'sleep-start' || currentMode === 'sleep-loop' || currentMode === 'work') {
      return;
    }
    currentMode = 'auto';
    movePlan = null;

    const anim = cfg.animations;
    const w = cfg.animationWeights;
    const pool = [];
    if (anim.idle.length && w.idle > 0) pool.push({ kind: 'idle', weight: w.idle });
    if (anim.turn.length && w.turn > 0) pool.push({ kind: 'turn', weight: w.turn });
    if (anim.moves.actions.length && w.move > 0) pool.push({ kind: 'move', weight: w.move });
    for (const cat of anim.categories) {
      if (cat.actions.length && cat.weight > 0) {
        pool.push({ kind: 'cat', cat, weight: cat.weight });
      }
    }

    if (!pool.length) {
      const fallback = anim.idle[0] || anim.clicks[0];
      if (fallback) playClip(fallback, { loop: true });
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
          phys.facing = -phys.facing;
          renderTransform();
          scheduleNextAuto();
        },
      });
      return;
    }

    if (chosen.kind === 'move') {
      const act = pick(anim.moves.actions);
      const def = anim.moves.default || {};
      const params = { ...def, ...(act.params || {}) };
      const b = stageBounds();
      const canLeft = phys.x - b.minX > 36;
      const canRight = b.maxX - phys.x > 36;
      let dir = phys.facing === 1 ? -1 : 1; // default sprites face left when facing=1
      if (dir < 0 && !canLeft) dir = 1;
      if (dir > 0 && !canRight) dir = -1;
      phys.facing = dir < 0 ? 1 : -1;
      const scale = petWidth / 462;
      const dist = (params.minDist + Math.random() * Math.max(10, (params.maxDist || 160) - (params.minDist || 40))) * scale;
      const lead = (params.leadSec ?? 1.5) * 1000;
      const walkMs = 4500;
      const now = performance.now();
      movePlan = {
        vx: (dir * dist) / (walkMs / 1000),
        startAt: now + lead,
        endAt: now + lead + walkMs,
      };
      playClip(act.name, {
        onEnded: () => {
          movePlan = null;
          scheduleNextAuto();
        },
      });
      return;
    }

    if (chosen.kind === 'cat') {
      const clip = pick(chosen.cat.actions);
      playClip(clip, {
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
    btnSleep.classList.add('active');
    btnSleep.textContent = 'Đánh thức';
    setStatusPill('sleep');
    showBubble(pick(cfg.texts.sleepStart), 4500);
    const startClip = pick(activeSleepSet.start);
    const goLoop = () => {
      if (currentMode !== 'sleep-start') return;
      currentMode = 'sleep-loop';
      playClip(pick(activeSleepSet.loop), { loop: true });
    };
    if (startClip) {
      playClip(startClip, { onEnded: goLoop });
    } else {
      goLoop();
    }
  }

  function wakeUp(customMsg) {
    if (!cfg) return;
    btnSleep.classList.remove('active');
    btnSleep.textContent = 'Ngủ';
    if (currentMode !== 'sleep-start' && currentMode !== 'sleep-loop') return;
    currentMode = 'sleep-end';
    setStatusPill('idle');
    showBubble(customMsg || pick(cfg.texts.sleepEnd), 4000);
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

  function triggerClickReaction() {
    if (!cfg) return;
    playClickSound();
    if (currentMode === 'sleep-start' || currentMode === 'sleep-loop') {
      wakeUp();
      return;
    }
    phys.squashKind = 'boing';
    phys.squashUntil = performance.now() + 260;
    const clip = pick(cfg.animations.clicks);
    showBubble(pick(cfg.texts.clicks), 3400);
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

  function applyAgentState(st) {
    if (!cfg) return;
    const ageMs = (st.serverNow || Date.now()) - (st.ts || 0);
    if (st.seq === 0 || ageMs > 120000) {
      setStatusPill('idle');
      return;
    }

    if (st.source === 'mcp') {
      if (ageMs > 15000) return;
      const act = st.mcpAction || '';
      if (act === 'sleep') { enterSleep(); return; }
      if (act === 'wake') { wakeUp(st.message || undefined); return; }
      if (act === 'random') { currentMode = 'auto'; scheduleNextAuto(); return; }
      if (st.message) showBubble(st.message, st.durationMs || 6500);
      const clipName = st.clip || (st.action && cfg.animations.actionClips?.[st.action]) || null;
      if (clipName) {
        currentMode = 'manual';
        movePlan = null;
        playClip(clipName, {
          noMirror: Boolean(st.noMirror) || isNoMirrorClip(clipName),
          onEnded: () => {
            currentMode = 'auto';
            setStatusPill('idle');
            scheduleNextAuto();
          },
        });
      }
      return;
    }

    if (!followAgent) return;
    const status = st.status || 'idle';

    if (status === 'greeting') {
      if (ageMs > 12000) return;
      if (currentMode === 'sleep-start' || currentMode === 'sleep-loop') {
        wakeUp(st.message);
        return;
      }
      setStatusPill('greeting');
      showBubble(st.message || 'Chào chủ nhân! Bé sẵn sàng rồi nè~', 5000);
      const wave = cfg.animations.clicks.find((c) => c.toLowerCase().includes('wave')) || pick(cfg.animations.clicks);
      if (wave) {
        currentMode = 'click';
        playClip(wave, {
          onEnded: () => {
            currentMode = 'auto';
            setStatusPill('idle');
            scheduleNextAuto();
          },
        });
      }
      return;
    }

    // Wake up gently if agent starts active work
    if ((currentMode === 'sleep-start' || currentMode === 'sleep-loop') && (status === 'thinking' || status === 'working')) {
      btnSleep.classList.remove('active');
      btnSleep.textContent = 'Ngủ';
    }

    clearTimeout(workDecayTimer);
    const tier = Number(st.tier);
    const actionKey = String(st.action || '');
    const actionMap = cfg.animations.actionClips || {};
    const tierClips = tier >= 0 ? cfg.animations.workStatus[tier] : null;
    const clip = (actionKey && actionMap[actionKey]) || pick(tierClips);
    const tierTexts = tier >= 0 ? cfg.texts.workStatus[tier] : null;
    const msg = st.message || pick(tierTexts) || '';

    const isOngoing = status === 'thinking' || status === 'working' || status === 'result' || status === 'waiting';
    const isBriefCelebrate = actionKey === 'celebrate_brief';
    if (!isOngoing && ageMs > 12000) {
      setStatusPill('idle');
      return;
    }

    const pillText = (status === 'working' || isBriefCelebrate) && st.message ? st.message : undefined;
    setStatusPill(status, pillText);
    if (msg) showBubble(msg, isOngoing && !isBriefCelebrate ? 0 : 6500);

    if (clip) {
      currentMode = 'work';
      movePlan = null;
      const shouldLoop = isOngoing && !isBriefCelebrate;
      playClip(clip, {
        loop: shouldLoop,
        onEnded: () => {
          if (!shouldLoop) {
            currentMode = 'auto';
            setStatusPill('idle');
            scheduleNextAuto();
          }
        },
      });
    }

    if (isOngoing && !isBriefCelebrate) {
      workDecayTimer = setTimeout(() => {
        if (currentMode === 'work') {
          currentMode = 'auto';
          setStatusPill('idle');
          showBubble('');
          scheduleNextAuto();
        }
      }, 90000);
    } else {
      workDecayTimer = setTimeout(() => {
        if (currentMode === 'work') {
          currentMode = 'auto';
          setStatusPill('idle');
          scheduleNextAuto();
        }
      }, 8500);
    }
  }

  async function pollAgentState() {
    try {
      const res = await fetch(`/api/state?since=${lastHookSeq}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.unchanged) return;
      lastHookSeq = data.seq || 0;
      applyAgentState(data);
    } catch {
      // silent retry
    }
  }

  // Pointer drag + throw physics
  elActor.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    elActor.setPointerCapture(e.pointerId);
    phys.dragging = true;
    phys.movedDuringDrag = false;
    phys.dragStartX = e.clientX;
    phys.dragStartY = e.clientY;
    const rect = elStage.getBoundingClientRect();
    phys.dragOffX = e.clientX - rect.left - phys.x;
    phys.dragOffY = e.clientY - rect.top - phys.y;
    phys.vx = 0;
    phys.vy = 0;
    phys.samples = [{ x: phys.x, y: phys.y, t: performance.now() }];
    movePlan = null;
    elActor.classList.add('dragging');
  });

  elActor.addEventListener('pointermove', (e) => {
    if (!phys.dragging) return;
    const dx = e.clientX - phys.dragStartX;
    const dy = e.clientY - phys.dragStartY;
    if (!phys.movedDuringDrag && Math.hypot(dx, dy) > 6) {
      phys.movedDuringDrag = true;
      if (cfg?.animations.drag.length) {
        currentMode = 'drag';
        playClip(pick(cfg.animations.drag), { loop: true });
      }
    }
    const rect = elStage.getBoundingClientRect();
    const b = stageBounds();
    phys.x = Math.max(b.minX, Math.min(b.maxX, e.clientX - rect.left - phys.dragOffX));
    phys.y = Math.max(b.minY, Math.min(b.floorY, e.clientY - rect.top - phys.dragOffY));
    const now = performance.now();
    phys.samples.push({ x: phys.x, y: phys.y, t: now });
    if (phys.samples.length > 6) phys.samples.shift();
    renderTransform();
  });

  function endDrag(e) {
    if (!phys.dragging) return;
    phys.dragging = false;
    elActor.classList.remove('dragging');
    try { elActor.releasePointerCapture(e.pointerId); } catch {}

    if (!phys.movedDuringDrag) {
      triggerClickReaction();
      return;
    }

    const now = performance.now();
    const recent = phys.samples.filter((s) => now - s.t < 110);
    if (recent.length >= 2) {
      const first = recent[0];
      const last = recent[recent.length - 1];
      const dt = Math.max(0.016, (last.t - first.t) / 1000);
      const gain = cfg?.physics?.throwPower ?? 0.9;
      phys.vx = Math.max(-1800, Math.min(1800, ((last.x - first.x) / dt) * gain));
      phys.vy = Math.max(-1800, Math.min(1800, ((last.y - first.y) / dt) * gain));
    }

    if (currentMode === 'drag') {
      currentMode = 'auto';
      scheduleNextAuto();
    }
  }

  elActor.addEventListener('pointerup', endDrag);
  elActor.addEventListener('pointercancel', endDrag);

  function triggerImpact() {
    if (!cfg?.physics?.impactAnimEnabled || !cfg.animations.impacts.length) return;
    if (currentMode === 'impact' || currentMode === 'work') return;
    currentMode = 'impact';
    movePlan = null;
    showBubble('Ái da… choáng quá trời ơi!', 2600);
    playClip(pick(cfg.animations.impacts), {
      onEnded: () => {
        currentMode = 'auto';
        scheduleNextAuto();
      },
    });
  }

  function renderTransform() {
    const b = stageBounds();
    elActor.style.transform = `translate3d(${phys.x.toFixed(1)}px, ${phys.y.toFixed(1)}px, 0)`;

    const now = performance.now();
    let sx = phys.facing;
    let sy = 1;
    let rot = 0;

    if (now < phys.squashUntil && phys.squashKind === 'boing') {
      const p = 1 - (phys.squashUntil - now) / 260;
      const wave = Math.sin(p * Math.PI * 2) * (1 - p);
      sx = phys.facing * (1 + wave * 0.14);
      sy = 1 - wave * 0.12;
    } else if (!phys.dragging && cfg?.physics?.flightTilt && phys.y < b.floorY - 4) {
      rot = Math.max(-18, Math.min(18, phys.vx * 0.018));
    }

    elVisual.style.transform = `scale(${sx.toFixed(3)}, ${sy.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;

    const airborne = Math.max(0, b.floorY - phys.y);
    const shadowScale = Math.max(0.35, 1 - airborne / 260);
    elShadow.style.opacity = String((0.85 * shadowScale).toFixed(2));
    elShadow.style.transform = `translateX(-50%) scale(${shadowScale.toFixed(2)})`;
  }

  let lastFrameTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastFrameTs) / 1000);
    lastFrameTs = now;

    if (cfg && !phys.dragging) {
      const b = stageBounds();
      const g = cfg.physics.gravity;
      const rest = cfg.physics.restitution;
      const fric = cfg.physics.groundFriction;

      if (movePlan && now >= movePlan.startAt && now <= movePlan.endAt && phys.y >= b.floorY - 2) {
        phys.x += movePlan.vx * dt;
        if (phys.x <= b.minX) {
          phys.x = b.minX;
          movePlan.vx = Math.abs(movePlan.vx);
          phys.facing = -1;
        } else if (phys.x >= b.maxX) {
          phys.x = b.maxX;
          movePlan.vx = -Math.abs(movePlan.vx);
          phys.facing = 1;
        }
      } else {
        const airborne = phys.y < b.floorY - 0.5 || Math.abs(phys.vy) > 1;
        if (airborne) {
          phys.vy += g * dt;
          phys.x += phys.vx * dt;
          phys.y += phys.vy * dt;

          let hardHit = false;
          if (phys.x < b.minX) {
            phys.x = b.minX;
            if (Math.abs(phys.vx) > 520) hardHit = true;
            phys.vx = -phys.vx * rest;
          } else if (phys.x > b.maxX) {
            phys.x = b.maxX;
            if (Math.abs(phys.vx) > 520) hardHit = true;
            phys.vx = -phys.vx * rest;
          }

          if (phys.y < b.minY && cfg.physics.ceilingBounce) {
            phys.y = b.minY;
            if (Math.abs(phys.vy) > 520) hardHit = true;
            phys.vy = -phys.vy * rest;
          } else if (phys.y >= b.floorY) {
            phys.y = b.floorY;
            if (Math.abs(phys.vy) > 680) hardHit = true;
            if (Math.abs(phys.vy) > 120) {
              phys.vy = -phys.vy * rest * 0.65;
            } else {
              phys.vy = 0;
            }
          }
          if (hardHit) triggerImpact();
        } else if (Math.abs(phys.vx) > 2) {
          phys.x += phys.vx * dt;
          phys.vx *= Math.exp(-fric * dt);
          if (phys.x < b.minX) {
            phys.x = b.minX;
            phys.vx = -phys.vx * rest;
          } else if (phys.x > b.maxX) {
            phys.x = b.maxX;
            phys.vx = -phys.vx * rest;
          }
          if (Math.abs(phys.vx) < 6) phys.vx = 0;
        }
      }
      renderTransform();
    }

    requestAnimationFrame(tick);
  }

  // Drawer UI
  const AGENT_TEST_STATES = [
    { label: 'Đang nghĩ', status: 'thinking', tier: 0, action: 'thinking', message: 'Đang nghĩ chút nha…' },
    { label: 'Viết / sửa code', status: 'working', tier: 1, action: 'coding', message: 'Đang chỉnh sửa code nè~' },
    { label: 'Đọc tài liệu', status: 'working', tier: 1, action: 'research', message: 'Đang đọc tài liệu & ghi chép…' },
    { label: 'Chạy test / build', status: 'working', tier: 1, action: 'testing', message: 'Đang chạy test / build, hồi hộp quá…' },
    { label: 'Test gãy (đập bàn)', status: 'error', tier: 5, action: 'rage', message: 'Úi, test / build gãy rồi! Xem ngay nha chủ nhân…' },
    { label: 'Chờ xác nhận', status: 'waiting', tier: 3, action: 'waiting', message: 'Chỗ này chờ chủ nhân chọn nè~' },
    { label: 'Hoàn thành', status: 'success', tier: 4, action: 'celebrate', notifySound: true, message: 'Xong hết rồi chủ nhân ơi!' },
    { label: 'Gặp lỗi', status: 'error', tier: 5, action: 'error', message: 'Úi, bước này lỗi rồi…' },
  ];

  function renderDrawer() {
    if (!cfg) return;
    const tabs = [
      ...cfg.animations.categories.map((c) => ({ id: c.id, label: c.id, items: c.actions, noMirror: c.noMirror })),
      { id: '__agent__', label: 'Thử Agent', items: AGENT_TEST_STATES },
    ];
    if (!activeDrawerTab && tabs.length) {
      activeDrawerTab = tabs.find((t) => t.id === 'Hội thoại')?.id || tabs[0].id;
    }

    elCatTabs.innerHTML = '';
    for (const t of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-tab${t.id === activeDrawerTab ? ' active' : ''}`;
      btn.textContent = t.label;
      btn.addEventListener('click', () => {
        activeDrawerTab = t.id;
        renderDrawer();
      });
      elCatTabs.appendChild(btn);
    }

    elActionGrid.innerHTML = '';
    const active = tabs.find((t) => t.id === activeDrawerTab);
    if (!active) return;

    if (active.id === '__agent__') {
      for (const st of active.items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'action-chip';
        btn.textContent = st.label;
        btn.addEventListener('click', async () => {
          try {
            const doFetch = window.sidecar?.fetch || fetch;
            await doFetch('/api/test-status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(st),
            });
            await pollAgentState();
          } catch {
            applyAgentState({ ...st, seq: ++lastHookSeq, ts: Date.now(), serverNow: Date.now() });
          }
        });
        elActionGrid.appendChild(btn);
      }
      return;
    }

    for (const clipName of active.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `action-chip${clipName === currentClip ? ' active' : ''}`;
      btn.dataset.clip = clipName;
      btn.textContent = clipName;
      btn.addEventListener('click', () => {
        clearTimeout(workDecayTimer);
        if (currentMode === 'sleep-start' || currentMode === 'sleep-loop') {
          btnSleep.classList.remove('active');
          btnSleep.textContent = 'Ngủ';
        }
        currentMode = 'manual';
        movePlan = null;
        setStatusPill('idle');
        playClip(clipName, {
          noMirror: active.noMirror || isNoMirrorClip(clipName),
          onEnded: () => {
            currentMode = 'auto';
            scheduleNextAuto();
          },
        });
      });
      elActionGrid.appendChild(btn);
    }
  }

  // Controls
  let overlayShown = true;
  if (btnOverlay) {
    btnOverlay.addEventListener('click', async () => {
      overlayShown = !overlayShown;
      btnOverlay.classList.toggle('active', overlayShown);
      try {
        const doFetch = window.sidecar?.fetch || fetch;
        await doFetch('/api/overlay-control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: overlayShown ? 'show' : 'hide' }),
        });
      } catch {}
    });
  }

  btnFollow.addEventListener('click', () => {
    followAgent = !followAgent;
    btnFollow.classList.toggle('active', followAgent);
    if (!followAgent && currentMode === 'work') {
      clearTimeout(workDecayTimer);
      currentMode = 'auto';
      setStatusPill('idle', 'Đã tạm tắt theo Agent');
      showBubble('');
      scheduleNextAuto();
    } else if (followAgent) {
      setStatusPill('idle');
      pollAgentState();
    }
  });

  btnSleep.addEventListener('click', () => {
    if (currentMode === 'sleep-start' || currentMode === 'sleep-loop') {
      wakeUp();
    } else {
      enterSleep();
    }
  });

  btnSound.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    btnSound.classList.toggle('active', soundEnabled);
    btnSound.textContent = soundEnabled ? 'Âm thanh: Bật' : 'Tắt tiếng';
    if (soundEnabled) playClickSound();
  });

  btnDrawer.addEventListener('click', () => {
    const open = elDrawer.classList.toggle('hidden') === false;
    btnDrawer.classList.toggle('active', open);
    if (open) renderDrawer();
    requestAnimationFrame(() => applySize(petWidth, false));
  });

  btnDrawerClose.addEventListener('click', () => {
    elDrawer.classList.add('hidden');
    btnDrawer.classList.remove('active');
    requestAnimationFrame(() => applySize(petWidth, false));
  });

  let overlayResizeTimer = null;
  elSizeSlider.addEventListener('input', () => {
    const nextW = Number(elSizeSlider.value);
    applySize(nextW, false);
    clearTimeout(overlayResizeTimer);
    overlayResizeTimer = setTimeout(async () => {
      try {
        const doFetch = window.sidecar?.fetch || fetch;
        await doFetch('/api/overlay-control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resize', petWidth: nextW }),
        });
      } catch {}
    }, 80);
  });

  btnRandom.addEventListener('click', () => {
    clearTimeout(workDecayTimer);
    if (currentMode === 'sleep-start' || currentMode === 'sleep-loop') {
      btnSleep.classList.remove('active');
      btnSleep.textContent = 'Ngủ';
    }
    currentMode = 'auto';
    scheduleNextAuto();
  });

  btnReset.addEventListener('click', () => {
    phys.vx = 0;
    phys.vy = 0;
    phys.facing = 1;
    applySize(petWidth, true);
  });

  window.addEventListener('resize', () => applySize(petWidth, false));

  async function boot() {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cfg = await res.json();
    } catch (err) {
      elAnimLabel.textContent = `Lỗi nạp cấu hình: ${err.message}`;
      return;
    }

    elPetName.textContent = cfg.petName || 'Bé hầu cá voi';
    elClipBadge.textContent = `${cfg.clipCount} clip`;
    if (cfg.clipCount === 0) {
      elEmptyNotice.classList.remove('hidden');
      return;
    }

    const stageW = elStage.getBoundingClientRect().width || 340;
    const initW = Math.max(190, Math.min(280, Math.round(stageW * 0.78)));
    elSizeSlider.value = String(initW);
    applySize(initW, true);
    renderDrawer();

    // Start autonomous chain and hook polling
    scheduleNextAuto();
    await pollAgentState();
    setInterval(pollAgentState, POLL_MS);
    requestAnimationFrame(tick);
  }

  boot();
})();
