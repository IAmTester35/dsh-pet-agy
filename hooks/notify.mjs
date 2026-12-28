/**
 * Antigravity lifecycle hook -> writes lightweight atomic state for AGY Pet Sidecar.
 * Always fails open (<15ms, exit 0) so it never slows down or blocks the agent loop.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || join(__dirname, '..');
const STATE_DIR = join(PLUGIN_ROOT, '.runtime');
const STATE_PATH = join(STATE_DIR, 'state.json');

const TOOL_LABELS_VI = {
  run_command: 'chạy lệnh terminal',
  read_file: 'đọc file',
  write_file: 'ghi file mới',
  edit_file: 'chỉnh sửa code',
  search_web: 'tìm kiếm web',
  invoke_subagent: 'gọi trợ lý phụ',
  call_mcp_tool: 'gọi công cụ MCP',
  ask_question: 'hỏi ý kiến chủ nhân',
  manage_task: 'kiểm tra tác vụ nền',
};

function shortToolName(raw) {
  if (!raw || typeof raw !== 'string') return 'công cụ';
  const clean = raw.trim();
  if (TOOL_LABELS_VI[clean]) return TOOL_LABELS_VI[clean];
  return clean.replaceAll('_', ' ').slice(0, 28);
}

function readStdinSync() {
  try {
    return readFileSync(0, 'utf-8');
  } catch {
    return '';
  }
}

function readPrevSeq() {
  try {
    const prev = JSON.parse(readFileSync(STATE_PATH, 'utf-8'));
    return Number.isFinite(prev?.seq) ? prev.seq : 0;
  } catch {
    return 0;
  }
}

function writeAtomicState(payload) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(payload), 'utf-8');
    renameSync(tmp, STATE_PATH);
  } catch {
    // Best-effort only: never block agent execution.
  }
}

function mapHookToPetState(input) {
  const ev = input?.hookEventName || '';
  const convId = input?.conversationId || '';
  const now = Date.now();
  const base = {
    seq: readPrevSeq() + 1,
    ts: now,
    conversationId: convId,
    hookEvent: ev,
  };

  if (ev === 'SessionStart') {
    return {
      ...base,
      status: 'greeting',
      tier: -1,
      tool: '',
      message: 'Chào chủ nhân! Bé hầu cá voi sẵn sàng rồi nè~',
    };
  }

  if (ev === 'PreInvocation') {
    return {
      ...base,
      status: 'thinking',
      tier: 0,
      tool: '',
      message: '',
    };
  }

  if (ev === 'PreToolUse') {
    const toolName = input?.toolCall?.name || '';
    if (toolName === 'ask_question') {
      return {
        ...base,
        status: 'waiting',
        tier: 3,
        tool: toolName,
        message: 'Chỗ này chờ chủ nhân chọn nè~',
      };
    }
    return {
      ...base,
      status: 'working',
      tier: 1,
      tool: toolName,
      message: `Đang ${shortToolName(toolName)} nè~`,
    };
  }

  if (ev === 'PostToolUse') {
    const toolName = input?.toolCall?.name || '';
    const hasError = Boolean(input?.error);
    if (hasError) {
      return {
        ...base,
        status: 'error',
        tier: 5,
        tool: toolName,
        message: `Úi, bước ${shortToolName(toolName)} bị lỗi rồi…`,
      };
    }
    return {
      ...base,
      status: 'result',
      tier: 2,
      tool: toolName,
      message: '',
    };
  }

  if (ev === 'Stop') {
    const reason = input?.terminationReason || '';
    const isErr = reason === 'ERROR' || reason.startsWith('MAX_') || Boolean(input?.error);
    const isCancel = reason === 'USER_CANCELED';
    if (isErr) {
      return {
        ...base,
        status: 'error',
        tier: 5,
        tool: '',
        message: 'Có chút trục trặc rồi, chủ nhân xem giúp bé với…',
      };
    }
    if (isCancel) {
      return {
        ...base,
        status: 'idle',
        tier: -1,
        tool: '',
        message: 'Đã dừng theo lệnh chủ nhân rồi nha~',
      };
    }
    return {
      ...base,
      status: 'success',
      tier: 4,
      tool: '',
      message: '',
    };
  }

  return null;
}

function responseForEvent(ev) {
  if (ev === 'PreToolUse') return { decision: 'allow' };
  if (ev === 'Stop') return { decision: 'stop' };
  return {};
}

let parsed = {};
try {
  const raw = readStdinSync().trim();
  if (raw) parsed = JSON.parse(raw);
} catch {
  parsed = {};
}

const nextState = mapHookToPetState(parsed);
if (nextState) {
  writeAtomicState(nextState);
}

process.stdout.write(JSON.stringify(responseForEvent(parsed?.hookEventName || '')));
