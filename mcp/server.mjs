#!/usr/bin/env node
/**
 * Zero-dependency MCP (Model Context Protocol) Stdio Server for dsh-pet-agy.
 * Lets Antigravity agents directly speak through the desktop pet, play animations,
 * change sleep/personality state, and inspect pet status.
 * Communicates with the sidecar/overlay atomically via <PLUGIN_ROOT>/.runtime/state.json.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || join(__dirname, '..');
const STATE_DIR = join(PLUGIN_ROOT, '.runtime');
const STATE_PATH = join(STATE_DIR, 'state.json');
const PREFS_PATH = join(STATE_DIR, 'prefs.json');

const HOME = homedir();
const DSH_ROOT = join(HOME, '.dsh');

const SEMANTIC_ACTIONS = [
  'celebrate',
  'coding',
  'research',
  'thinking',
  'testing',
  'git',
  'waiting',
  'rage',
  'error',
  'yawn',
  'wave',
];

const WEBM_SEARCH_DIRS = [
  join(PLUGIN_ROOT, 'assets', 'webm'),
  join(DSH_ROOT, 'dsh-pet', 'main-animation', 'webm'),
  join(PLUGIN_ROOT, 'vendor', 'dsh-pet', 'assets', 'webm'),
  join(DSH_ROOT, 'profiles', 'desktop', 'node_modules', 'dsh-pet', 'assets', 'webm'),
  join(DSH_ROOT, 'profiles', 'web', 'node_modules', 'dsh-pet', 'assets', 'webm'),
];

function readJsonSafe(filePath, fallback) {
  try {
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf-8'));
    }
  } catch {}
  return fallback;
}

function listAvailableClips() {
  const names = new Set();
  for (const dir of WEBM_SEARCH_DIRS) {
    if (!existsSync(dir)) continue;
    try {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (ent.isFile() && ent.name.toLowerCase().endsWith('.webm')) {
          names.add(ent.name.slice(0, -5));
        }
      }
    } catch {}
  }
  return [...names].sort();
}

function writeAtomicCommand(patch) {
  const prev = readJsonSafe(STATE_PATH, {});
  const prevSeq = Number.isFinite(prev?.seq) ? prev.seq : 0;
  const next = {
    seq: prevSeq + 1,
    ts: Date.now(),
    conversationId: String(prev?.conversationId || ''),
    hookEvent: 'McpTool',
    source: 'mcp',
    turnStartedAt: Number.isFinite(prev?.turnStartedAt) ? prev.turnStartedAt : 0,
    lastToolKind: String(prev?.lastToolKind || ''),
    status: 'mcp',
    tier: -1,
    action: '',
    clip: '',
    mcpAction: '',
    tool: '',
    message: '',
    durationMs: 6500,
    forceBubble: false,
    noMirror: false,
    notifySound: false,
    personality: '',
    ...patch,
  };
  mkdirSync(STATE_DIR, { recursive: true });
  const tmp = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next), 'utf-8');
  renameSync(tmp, STATE_PATH);
  return next;
}

const TOOLS = [
  {
    name: 'pet_say',
    description:
      'Make the Antigravity desktop pet (DSH Pet) display a short speech bubble and optionally play an emotion animation or gentle chime. Ideal for celebrating finished milestones, warning about critical failures, or greeting the user.',
    inputSchema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Short message to show in the pet speech bubble (keep concise, <= 120 chars).',
        },
        emotion: {
          type: 'string',
          enum: SEMANTIC_ACTIONS,
          description: 'Optional semantic animation to play alongside the bubble (e.g. celebrate, coding, rage, wave, yawn).',
        },
        chime: {
          type: 'boolean',
          description: 'If true, play a gentle completion chime sound.',
        },
        durationMs: {
          type: 'number',
          description: 'How long to show the bubble in milliseconds (default 6500, range 1500-20000).',
        },
        forceBubble: {
          type: 'boolean',
          description: 'If true, show the bubble even when personality is set to silent (default false).',
        },
      },
      required: ['message'],
    },
  },
  {
    name: 'pet_anim',
    description:
      'Play a specific animation clip on the Antigravity desktop pet, by either semantic action key or exact clip name from pet_status.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: SEMANTIC_ACTIONS,
          description: 'Semantic action key (works across English and Chinese dsh-pet clip names).',
        },
        clip: {
          type: 'string',
          description: 'Exact .webm clip name (without .webm extension), e.g. "Yeah what to eat" or "Rubiks cube".',
        },
        message: {
          type: 'string',
          description: 'Optional short bubble text to show while the clip plays.',
        },
        noMirror: {
          type: 'boolean',
          description: 'Prevent horizontal mirroring (recommended for clips with text bubbles).',
        },
      },
    },
  },
  {
    name: 'pet_mood',
    description:
      'Change the desktop pet state (sleep, wake, random animation) or switch dialogue personality preset (cute, roast, silent).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['sleep', 'wake', 'random'],
          description: 'Optional state command to execute on the pet.',
        },
        personality: {
          type: 'string',
          enum: ['cute', 'roast', 'silent'],
          description: 'Optional dialogue personality preset to switch to and persist.',
        },
        message: {
          type: 'string',
          description: 'Optional short bubble message when waking up.',
        },
      },
    },
  },
  {
    name: 'pet_status',
    description:
      'Inspect the desktop pet current state, saved preferences (size, personality, auto-sleep, chime), semantic action keys, and available clip count.',
    inputSchema: {
      type: 'object',
      properties: {
        includeClips: {
          type: 'boolean',
          description: 'If true, include the full list of available .webm clip names.',
        },
      },
    },
  },
];

function handleToolCall(name, args = {}) {
  if (name === 'pet_say') {
    const rawMsg = typeof args.message === 'string' ? args.message.trim() : '';
    if (!rawMsg) {
      return { isError: true, content: [{ type: 'text', text: 'Missing required "message" string.' }] };
    }
    const message = rawMsg.slice(0, 160);
    const emotion = typeof args.emotion === 'string' && SEMANTIC_ACTIONS.includes(args.emotion) ? args.emotion : '';
    const durationMs = Math.max(1500, Math.min(20000, Number(args.durationMs) || 6500));
    const st = writeAtomicCommand({
      mcpAction: 'say',
      action: emotion,
      message,
      durationMs,
      notifySound: Boolean(args.chime),
      forceBubble: Boolean(args.forceBubble),
    });
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, seq: st.seq, message, emotion: emotion || null, chime: st.notifySound }) }],
    };
  }

  if (name === 'pet_anim') {
    const action = typeof args.action === 'string' && SEMANTIC_ACTIONS.includes(args.action) ? args.action : '';
    const clip = typeof args.clip === 'string' ? args.clip.trim() : '';
    if (!action && !clip) {
      return { isError: true, content: [{ type: 'text', text: 'Provide either "action" or "clip".' }] };
    }
    if (clip && (clip.includes('..') || clip.includes('/') || clip.includes('\\'))) {
      return { isError: true, content: [{ type: 'text', text: 'Invalid clip name.' }] };
    }
    const message = typeof args.message === 'string' ? args.message.trim().slice(0, 160) : '';
    const st = writeAtomicCommand({
      mcpAction: 'anim',
      action,
      clip,
      message,
      noMirror: Boolean(args.noMirror),
    });
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, seq: st.seq, action: action || null, clip: clip || null }) }],
    };
  }

  if (name === 'pet_mood') {
    const mode = typeof args.mode === 'string' && ['sleep', 'wake', 'random'].includes(args.mode) ? args.mode : '';
    const personality =
      typeof args.personality === 'string' && ['cute', 'roast', 'silent'].includes(args.personality)
        ? args.personality
        : '';
    if (!mode && !personality) {
      return { isError: true, content: [{ type: 'text', text: 'Provide "mode" (sleep/wake/random) and/or "personality" (cute/roast/silent).' }] };
    }
    const message = typeof args.message === 'string' ? args.message.trim().slice(0, 160) : '';
    const st = writeAtomicCommand({
      mcpAction: mode || 'personality',
      personality,
      message,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, seq: st.seq, mode: mode || null, personality: personality || null }) }],
    };
  }

  if (name === 'pet_status') {
    const state = readJsonSafe(STATE_PATH, { seq: 0, status: 'idle' });
    const prefs = readJsonSafe(PREFS_PATH, {});
    const clips = listAvailableClips();
    const summary = {
      state,
      prefs: {
        petWidth: prefs.petWidth ?? 240,
        personality: prefs.personality ?? 'cute',
        followAgent: prefs.followAgent !== false,
        autoSleepEnabled: prefs.autoSleepEnabled !== false,
        longTaskChimeEnabled: prefs.longTaskChimeEnabled !== false,
        soundEnabled: Boolean(prefs.soundEnabled),
      },
      semanticActions: SEMANTIC_ACTIONS,
      clipCount: clips.length,
      ...(args.includeClips ? { clips } : {}),
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    };
  }

  return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleMessage(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;

  // Notifications have no id and expect no reply
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return;
  }

  if (method === 'initialize') {
    const proto = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: proto,
        capabilities: { tools: {} },
        serverInfo: { name: 'dsh-pet-agy', version: '1.0.0' },
      },
    });
    return;
  }

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    const result = handleToolCall(toolName, toolArgs);
    send({ jsonrpc: '2.0', id, result });
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleMessage(JSON.parse(trimmed));
  } catch (err) {
    process.stderr.write(`[dsh-pet-mcp] invalid json: ${err.message}\n`);
  }
});
