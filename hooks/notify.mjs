/**
 * Antigravity lifecycle hook -> writes lightweight atomic state for DSH Pet Sidecar.
 * Maps specific tool categories (coding, research, test/build, git, waiting, errors)
 * and tracks turn duration so long tasks (>20s) can play a gentle completion chime.
 * Always fails open (<15ms, exit 0) so it never slows down or blocks the agent loop.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || join(__dirname, '..');
const STATE_DIR = join(PLUGIN_ROOT, '.runtime');
const STATE_PATH = join(STATE_DIR, 'state.json');

const LONG_TASK_THRESHOLD_MS = 20_000;

const TEST_BUILD_RE = /\b(pytest|vitest|jest|mocha|playwright|npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|lint|typecheck)|npx(?:\.cmd)?\s+tsc|cargo\s+(?:test|build|check)|go\s+test|mvn\s+test|gradle\s+test|dotnet\s+test)\b/i;
const GIT_RE = /\b(git\s+(?:status|diff|commit|push|pull|merge|rebase|checkout|branch|log)|gh\s+(?:pr|repo|issue|api))\b/i;

const TOOL_LABELS_VI = {
  run_command: 'chạy lệnh terminal',
  read_file: 'đọc file',
  write_file: 'viết file mới',
  edit_file: 'chỉnh sửa code',
  search_web: 'tra cứu web',
  invoke_subagent: 'gọi trợ lý phụ',
  call_mcp_tool: 'gọi công cụ MCP',
  run_workflow: 'chạy quy trình tự động',
  ask_question: 'chờ chủ nhân chọn',
  manage_task: 'kiểm tra tác vụ nền',
  read_resource: 'đọc tài nguyên',
  list_resources: 'liệt kê tài nguyên',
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

function readPrevState() {
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf-8')) || {};
  } catch {
    return {};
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

function classifyCommand(args) {
  const cmd = String(args?.CommandLine || args?.command || args?.cmd || '');
  if (!cmd) return 'terminal';
  if (TEST_BUILD_RE.test(cmd)) return 'testing';
  if (GIT_RE.test(cmd)) return 'git';
  return 'terminal';
}

function isOwnPetMcpTool(toolName, args) {
  if (/^pet_(say|anim|mood|status)$/i.test(toolName)) return true;
  if (toolName === 'call_mcp_tool') {
    const srv = String(args?.ServerName || args?.serverName || '');
    const tn = String(args?.ToolName || args?.toolName || '');
    if (/dsh-pet/i.test(srv) || /^pet_(say|anim|mood|status)$/i.test(tn)) return true;
  }
  return false;
}

function mapHookToPetState(input, prev) {
  const ev = input?.hookEventName || '';
  const convId = input?.conversationId || '';
  const now = Date.now();
  const prevSeq = Number.isFinite(prev?.seq) ? prev.seq : 0;
  const prevTurnStart = Number.isFinite(prev?.turnStartedAt) ? prev.turnStartedAt : 0;

  const base = {
    seq: prevSeq + 1,
    ts: now,
    conversationId: convId,
    hookEvent: ev,
    turnStartedAt: prevTurnStart,
    lastToolKind: String(prev?.lastToolKind || ''),
    notifySound: false,
  };

  if (ev === 'SessionStart') {
    return {
      ...base,
      turnStartedAt: 0,
      lastToolKind: '',
      status: 'greeting',
      tier: -1,
      action: 'wave',
      tool: '',
      message: 'Chào chủ nhân! Bé hầu cá voi sẵn sàng rồi nè~',
    };
  }

  const prevIsFreshMcp =
    prev?.source === 'mcp' &&
    Number.isFinite(prev?.ts) &&
    now - prev.ts < Math.max(6000, Number(prev?.durationMs) || 8000);

  if (ev === 'PreInvocation') {
    const invNum = Number(input?.invocationNum ?? 0);
    // Do not clobber an explicit MCP pet_say/pet_anim/pet_mood command on follow-up invocations
    if (invNum > 0 && prevIsFreshMcp) return null;
    const turnStartedAt = invNum === 0 || !prevTurnStart ? now : prevTurnStart;
    return {
      ...base,
      turnStartedAt,
      status: 'thinking',
      tier: 0,
      action: 'thinking',
      tool: '',
      message: '',
    };
  }

  if (ev === 'PreToolUse') {
    const toolName = String(input?.toolCall?.name || '');
    const args = input?.toolCall?.args || {};
    if (isOwnPetMcpTool(toolName, args)) return null;
    const turnStartedAt = prevTurnStart || now;

    if (toolName === 'ask_question') {
      return {
        ...base,
        turnStartedAt,
        lastToolKind: 'waiting',
        status: 'waiting',
        tier: 3,
        action: 'waiting',
        tool: toolName,
        message: 'Chỗ này chờ chủ nhân quyết định nè~',
      };
    }

    if (toolName === 'edit_file' || toolName === 'write_file') {
      return {
        ...base,
        turnStartedAt,
        lastToolKind: 'coding',
        status: 'working',
        tier: 1,
        action: 'coding',
        tool: toolName,
        message: toolName === 'write_file' ? 'Đang viết file mới nè~' : 'Đang chỉnh sửa code nè~',
      };
    }

    if (toolName === 'read_file' || toolName === 'search_web' || toolName === 'read_resource' || toolName === 'list_resources') {
      return {
        ...base,
        turnStartedAt,
        lastToolKind: 'research',
        status: 'working',
        tier: 1,
        action: 'research',
        tool: toolName,
        message: toolName === 'search_web' ? 'Đang tra cứu trên mạng nè~' : 'Đang đọc tài liệu & ghi chép…',
      };
    }

    if (toolName === 'run_command') {
      const kind = classifyCommand(args);
      if (kind === 'testing') {
        return {
          ...base,
          turnStartedAt,
          lastToolKind: 'testing',
          status: 'working',
          tier: 1,
          action: 'testing',
          tool: toolName,
          message: 'Đang chạy test / build, hồi hộp quá…',
        };
      }
      if (kind === 'git') {
        return {
          ...base,
          turnStartedAt,
          lastToolKind: 'git',
          status: 'working',
          tier: 1,
          action: 'git',
          tool: toolName,
          message: 'Đang xử lý Git / GitHub nè~',
        };
      }
      return {
        ...base,
        turnStartedAt,
        lastToolKind: 'terminal',
        status: 'working',
        tier: 1,
        action: 'terminal',
        tool: toolName,
        message: 'Đang chạy lệnh terminal nè~',
      };
    }

    return {
      ...base,
      turnStartedAt,
      lastToolKind: 'working',
      status: 'working',
      tier: 1,
      action: 'working',
      tool: toolName,
      message: `Đang ${shortToolName(toolName)} nè~`,
    };
  }

  if (ev === 'PostToolUse') {
    const toolName = String(input?.toolCall?.name || '');
    const args = input?.toolCall?.args || {};
    if (isOwnPetMcpTool(toolName, args)) return null;
    const hasError = Boolean(input?.error);
    const cmdKind = toolName === 'run_command' ? classifyCommand(args) : String(prev?.lastToolKind || '');

    if (hasError) {
      if (cmdKind === 'testing') {
        return {
          ...base,
          status: 'error',
          tier: 5,
          action: 'rage',
          tool: toolName,
          message: 'Úi, test / build gãy rồi! Xem ngay nha chủ nhân…',
        };
      }
      return {
        ...base,
        status: 'error',
        tier: 5,
        action: 'error',
        tool: toolName,
        message: `Úi, bước ${shortToolName(toolName)} bị lỗi rồi…`,
      };
    }

    if (cmdKind === 'testing') {
      return {
        ...base,
        status: 'result',
        tier: 4,
        action: 'celebrate_brief',
        tool: toolName,
        message: 'Test / build xanh lè luôn!',
      };
    }

    return {
      ...base,
      status: 'result',
      tier: 2,
      action: 'result',
      tool: toolName,
      message: '',
    };
  }

  if (ev === 'Stop') {
    const reason = String(input?.terminationReason || '');
    const isErr = reason === 'ERROR' || reason.startsWith('MAX_') || Boolean(input?.error);
    const isCancel = reason === 'USER_CANCELED';
    const turnDurationMs = prevTurnStart > 0 ? Math.max(0, now - prevTurnStart) : 0;
    const isLongTask = turnDurationMs >= LONG_TASK_THRESHOLD_MS;
    const durationSec = Math.round(turnDurationMs / 1000);

    if (isErr) {
      return {
        ...base,
        turnStartedAt: 0,
        lastToolKind: '',
        status: 'error',
        tier: 5,
        action: 'error',
        tool: '',
        notifySound: isLongTask,
        turnDurationSec: durationSec,
        message: 'Có chút trục trặc rồi, chủ nhân xem giúp bé với…',
      };
    }
    if (isCancel) {
      return {
        ...base,
        turnStartedAt: 0,
        lastToolKind: '',
        status: 'idle',
        tier: -1,
        action: 'idle',
        tool: '',
        turnDurationSec: durationSec,
        message: 'Đã dừng theo lệnh chủ nhân rồi nha~',
      };
    }
    // Preserve explicit MCP pet command (e.g. pet_say / pet_mood sleep) called at the end of a turn
    if (prevIsFreshMcp) return null;
    return {
      ...base,
      turnStartedAt: 0,
      lastToolKind: '',
      status: 'success',
      tier: 4,
      action: 'celebrate',
      tool: '',
      notifySound: isLongTask,
      turnDurationSec: durationSec,
      message: isLongTask ? `Xong hết rồi chủ nhân ơi! (${durationSec}s)` : '',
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

const prev = readPrevState();
const nextState = mapHookToPetState(parsed, prev);
if (nextState) {
  writeAtomicState(nextState);
}

process.stdout.write(JSON.stringify(responseForEvent(parsed?.hookEventName || '')));
