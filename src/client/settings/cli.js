import { msg } from '../shared/preferences.js';

export function cliStatus(result) {
  switch (result?.status) {
    case undefined: return msg('尚未手动检测', 'No manual check yet');
    case 'checking': return msg('正在检测…', 'Checking…');
    case 'runnable': return msg('可运行', 'Runnable') + ' · ' + result.version;
    case 'not_found': return msg('未找到 Playground CLI', 'Playground CLI not found');
    case 'node_missing': return msg('缺少 Node.js。请安装 Node.js 并确保 DSH 能找到它。', 'Node.js is missing. Install it and make sure DSH can find it.');
    case 'timeout': return msg('检测超时，请重试。', 'The check timed out. Try again.');
    case 'invalid_version': return msg('无法解析 CLI 版本号，请核对 CLI 路径后重试。', 'Could not read the CLI version. Check the CLI path and try again.');
    default: return msg('无法运行 CLI，请核对 CLI 路径后重试。', 'Could not run the CLI. Check the CLI path and try again.');
  }
}
