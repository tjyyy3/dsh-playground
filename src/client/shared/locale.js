import { currentLanguage, getPreference } from './preferences.js';

const locales = {
  zh: {
    tools: {
      playground_controller_task_results: '任务成绩',
      playground_list_challenges: '赛题搜索', playground_get_challenge: '赛题详情',
      playground_list_attempts: '赛题提交', playground_get_attempt: '评测结果',
      playground_submit_attempt: '提交与评测', playground_list_competitions: '比赛与赛季',
      playground_get_competition: '比赛详情', playground_list_my_attempts: '我的提交',
      playground_start_task: '新建任务对话', playground_bind_task: '绑定当前对话', playground_check_materials: '提交前检查', playground_task: '任务状态',
      playground_open_controller: '打开工作区主控', playground_controller_codex_chats: '外部 Codex 对话',
      playground_submit: '提交到 Playground',
    },
    preparing: '正在准备参数…', running: '正在查询…', uploading: '正在提交评测包…', approving: '正在提交…', failed: '操作未完成', loaded: '查询完成',
    deadline: '截止时间', challengeCount: '赛题数量', threshold: '完成门槛',
    unknown: '未知', id: '编号', submissionId: '提交编号', challenge: '赛题', bundle: '评测包',
    total: '总计', trace: '轨迹步数', empty: '暂无匹配结果', more: '仅展示前 5 条，可在对话中继续查询。',
    finalScore: '最终分数', referenceScore: '参考分（未确认最终）', awaitingScore: '等待评分，暂无最终分数',
    metricTitle: '关键指标', metricHint: '指标可能来自上传校验；是否完成评分以平台状态为准。',
    snapshot: '状态以本次查询为准。', nextAttempt: '可以继续问：查询提交状态，编号', raw: '查看完整工具结果',
    states: { draft: '草稿', active: '进行中', ended: '已结束', archived: '已归档', open: '开放',
      closed: '已关闭', finished: '已结束', upcoming: '尚未开赛', unstarted: '尚未开赛', not_started: '尚未开赛',
      submitted: '已提交', scored: '已评分', queued: '排队中', evaluating: '评测中', provisional: '暂存分', final: '评分完成',
      failed: '失败', evaluation_failed: '评测失败', ready: '已接收', incomplete: '材料不完整', awaiting_bundle: '等待评测包', awaiting_receipt: '等待接收评测包',
      awaiting_review: '等待审核', unknown: '未知', not_scored: '不计入评测', rejected: '未通过',
      late_scored: '赛后已评分', pending_review: '等待审核', scoring: '评测中' },
    progress: { created: '任务已创建', running: 'Agent 执行中', submitted: '已提交，等待结果', evaluating: '评测中',
      final: '已出最终分', finalLate: '已出最终分（赛后）', notScored: '不计入评测', failed: '评测未通过', incomplete: '提交未完成',
      notSubmitted: '未提交', notUploaded: '评测包未上传', notReceived: '未收到评测包，需重新提交', attempt: '提交', reference: '参考', points: '分' },
    metrics: { accuracy: '准确率', packaging: '包装完整性', executability: '可执行性', output_coverage: '输出覆盖',
      result_fidelity: '结果一致性', trace_quality: '轨迹质量', reproduction: '复现', evidence: '证据', total: '合计' },
    challengeGroups: { bonus: '附加题' },
  },
  en: {
    tools: {
      playground_controller_task_results: 'Task results',
      playground_list_challenges: 'Challenge search', playground_get_challenge: 'Challenge details',
      playground_list_attempts: 'Challenge submissions', playground_get_attempt: 'Evaluation results',
      playground_submit_attempt: 'Submit for evaluation', playground_list_competitions: 'Competitions',
      playground_get_competition: 'Competition details', playground_list_my_attempts: 'My submissions',
      playground_start_task: 'New task conversation', playground_bind_task: 'Bind this conversation', playground_check_materials: 'Submission checks', playground_task: 'Task status',
      playground_open_controller: 'Open workspace controller', playground_controller_codex_chats: 'External Codex chats',
      playground_submit: 'Submit to Playground',
    },
    preparing: 'Preparing arguments…', running: 'Querying…', uploading: 'Submitting bundle…', approving: 'Submitting…', failed: 'Operation incomplete', loaded: 'Query complete',
    deadline: 'Deadline', challengeCount: 'Challenges', threshold: 'Completion threshold',
    unknown: 'Unknown', id: 'ID', submissionId: 'Submission ID', challenge: 'Challenge', bundle: 'Bundle',
    total: 'Total', trace: 'Trace steps', empty: 'No matching results', more: 'Showing the first 5 entries. Ask in chat for more.',
    finalScore: 'Final score', referenceScore: 'Reference score (not confirmed final)', awaitingScore: 'Awaiting evaluation; no final score',
    metricTitle: 'Key metrics', metricHint: 'Metrics may come from upload validation. The platform state determines whether evaluation is complete.',
    snapshot: 'Status reflects this query.', nextAttempt: 'Ask in chat to refresh submission', raw: 'Full tool result',
    states: { draft: 'Draft', active: 'Active', ended: 'Ended', archived: 'Archived', open: 'Open',
      closed: 'Closed', finished: 'Finished', upcoming: 'Not started yet', unstarted: 'Not started yet', not_started: 'Not started yet',
      submitted: 'Submitted', scored: 'Scored', queued: 'Queued', evaluating: 'Evaluating', provisional: 'Provisional', final: 'Final',
      failed: 'Failed', evaluation_failed: 'Evaluation failed', ready: 'Accepted', incomplete: 'Incomplete', awaiting_bundle: 'Awaiting bundle', awaiting_receipt: 'Awaiting receipt',
      awaiting_review: 'Awaiting review', unknown: 'Unknown', not_scored: 'Not scored', rejected: 'Rejected',
      late_scored: 'Scored after deadline', pending_review: 'Pending review', scoring: 'Scoring' },
    progress: { created: 'Task created', running: 'Agent running', submitted: 'Submitted, awaiting result', evaluating: 'Evaluating',
      final: 'Final score available', finalLate: 'Final score available (after deadline)', notScored: 'Not scored', failed: 'Evaluation not passed', incomplete: 'Submission incomplete',
      notSubmitted: 'Not submitted', notUploaded: 'Bundle not uploaded', notReceived: 'Bundle not received, submit again', attempt: 'Submission', reference: 'Ref.', points: 'pts' },
    metrics: { accuracy: 'Accuracy', packaging: 'Packaging', executability: 'Executability', output_coverage: 'Output coverage',
      result_fidelity: 'Result fidelity', trace_quality: 'Trace quality', reproduction: 'Reproduction', evidence: 'Evidence', total: 'Total' },
    challengeGroups: { bonus: 'Bonus' },
    groupNames: {
      '附加题': 'Bonus', '文献检索': 'Literature Search', '文献阅读': 'Literature Reading', '资料管理': 'Research Library',
      '学术写作': 'Academic Writing', '学术审查': 'Academic Review', '深度研究与文献综述': 'Deep Research and Literature Review',
      '科研数据分析': 'Research Data Analysis', '科研绘图': 'Scientific Graphics', '学术 PPT': 'Academic Slides', '实验方案设计': 'Experimental Design',
      '论文复现': 'Paper Reproduction', '软件构造': 'Software Construction', '红蓝对抗': 'Red vs. Blue', '科学狐狸': 'Science Fox',
      '材料科研 Agent 全栈开发实习生': 'Full-stack Intern, Materials Research Agents',
      'AI for Science药物研发研究员/实习生': 'AI for Drug Discovery Researcher / Intern',
      '科研 Agent 全栈开发工程师／实习生': 'Full-stack Engineer / Intern, Research Agents',
      'FDE 前线部署工程师／实习生': 'Forward-Deployed Engineer / Intern', 'AI4S 智能大装置工程开发实习生': 'AI4S Research Facilities Engineering Intern',
      '创新算法研究员/实习生(解谱方向)': 'Algorithm Researcher / Intern, Spectral Analysis',
      '创新算法研究员／实习生(LKM 方向)': 'Algorithm Researcher / Intern, LKM', '产品实习生': 'Product Intern', '运营实习生': 'Operations Intern',
    },
  },
};

function stateLabel(state, t) {
  return Object.hasOwn(locales.en.states, state) ? t(`states.${state}`) : state || t('unknown');
}

const zhText = (key) => key.split('.').reduce((value, part) => value?.[part], locales[currentLanguage()]) ?? key;
const resolveText = (hostText) => (!getPreference('language') && typeof hostText === 'function' ? hostText : zhText);

export const metricLabel = (label, t = zhText) => Object.hasOwn(locales.en.metrics, label) ? t(`metrics.${label}`) : label;

export { locales, resolveText, stateLabel, zhText };

