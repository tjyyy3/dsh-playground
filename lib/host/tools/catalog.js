import { CHALLENGE_PAGE_SIZE_MAX, cleanString, COMPETITION_STATUSES } from '../../api.js';
import { createCatalog, readCompetitionTable } from '../../catalog.js';
import { COMPETITION_IDS, findCompetition, GROUPED_COMPETITION_IDS, isOverviewCompetitionId } from '../../competitions.js';
import { formatChallenge, formatCompetition, formatCompetitions, formatContestList, formatContests, formatList } from '../../format.js';
import { fail } from '../../workflow-result.js';
import { errorValue, renderResult, toToolValue } from '../views.js';
import { ERROR_SCHEMA } from './shared.js';

// One official group of a contest or of one of its periods, with the number of challenges it holds.
const CONTEST_GROUP_SCHEMA = {
  type: 'object',
  properties: {
    key: { type: 'string' },
    labelZh: { type: 'string' },
    labelEn: { type: 'string' },
    count: { type: 'integer' },
  },
  required: ['key', 'count'],
};

// One period of the workbench contest table: its counts at the time of the read and its official groups.
const CONTEST_PERIOD_SCHEMA = {
  type: 'object',
  properties: {
    slug: { type: 'string' },
    labelZh: { type: 'string' },
    status: { type: 'string' },
    count: { type: 'integer' },
    groupedCount: { type: 'integer' },
    groups: {
      type: 'array',
      items: CONTEST_GROUP_SCHEMA,
    },
  },
  required: ['slug', 'count'],
};

const CONTEST_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    kind: { type: 'string' },
    season: { type: 'string' },
    name: { type: 'string' },
    nameZh: { type: 'string' },
    summary: { type: 'string' },
    summaryZh: { type: 'string' },
    overviewOnly: { type: 'boolean' },
    overviewStale: { type: 'boolean' },
    status: { type: 'string' },
    startAt: { type: 'string' },
    endAt: { type: 'string' },
    timeText: { type: 'string' },
    webUrl: { type: 'string' },
    periodsStale: { type: 'boolean' },
    periods: { type: 'array', items: CONTEST_PERIOD_SCHEMA },
    groups: { type: 'array', items: CONTEST_GROUP_SCHEMA },
    groupsStale: { type: 'boolean' },
  },
};

const COMPETITION_PROPERTIES = {
  id: { type: 'integer' },
  slug: { type: 'string' },
  name: { type: 'string' },
  nameZh: { type: 'string' },
  seasonLabel: { type: 'string' },
  status: { type: 'string' },
  startAt: { type: 'string' },
  endAt: { type: 'string' },
  visibility: { type: 'string' },
  completionThreshold: { type: 'number' },
  challengeIds: { type: 'array', items: { type: 'string' } },
};

const COMPETITION_VIEWS = ['seasons', 'contests'];

export function createCompetitionListTool(client) {
  return {
    name: 'playground_list_competitions',
    description: 'List Playground competitions. The default view, seasons, lists the platform hackathon seasons with numeric id, slug, lifecycle status, deadlines, completion threshold, and challenge ids. Read one season with playground_get_competition, and filter seasons with status. view contests lists the contest table the Playground workbench shows instead. Use view contests first when the user names a built-in contest or a period, such as 玻尔AI产品周赛第四期. Match the name to nameZh, then copy the contest id, a period slug, and a group key into playground_list_challenges as competition, period, and group. Do not invent them. A contest with periods lists them in official order, each with slug, labelZh, status, and count, the number of challenges open in that period. A period the official schedule groups also has groupedCount, the number of distinct challenges in its groups, and its groups in official order, each with key, labelZh when known, and count. count can be greater than groupedCount when some challenges belong to no official group. One challenge can belong to several groups, so the group counts can add up to more than groupedCount. Report count and groupedCount, and do not present the sum of the group counts as the whole period. A contest without periods can carry its own official groups instead, each with key, labelZh when known, and count: 追光者计划·招募赛 by the 岗位 it recruits for, 科学骑士大师赛 by scoring round, and Paper2Arm 黑客松 · 第二季 by hackathon track. Copy such a group key into playground_list_challenges as group with competition and no period. These groups are read from the platform on each table read, so groupsStale on a contest means its groups could not be refreshed and may be out of date or incomplete. A period of 大科学装置专项赛 or 科学骑士大师赛 · 北大专区 counts 0 until its official start. A row with kind season has no contest id. Pass its season to playground_list_challenges as season. season does not select a period. A row with kind overview (id overview:<id>, overviewOnly true) is auto-discovered from the website and has no locally synced challenge list yet; share its webUrl or browse all challenges instead. status applies to the seasons view only. This tool only reads. It does not open a conversation, delegate work, or submit.',
    parameters: { type: 'object', properties: {
      status: { type: 'string', enum: COMPETITION_STATUSES, description: 'Optional lifecycle filter of the seasons view.' },
      view: { type: 'string', enum: COMPETITION_VIEWS, description: 'seasons, the default, lists platform hackathon seasons by numeric id. contests lists the workbench contest table with the contest ids, periods, and official groups that playground_list_challenges accepts, including the groups of a contest that has no periods.' },
    } },
    output: {
      schema: { type: 'object', properties: {
        ok: { type: 'boolean' }, baseUrl: { type: 'string' }, total: { type: 'integer' },
        items: { type: 'array', items: { type: 'object', properties: COMPETITION_PROPERTIES } },
        view: { type: 'string', enum: COMPETITION_VIEWS },
        contests: { type: 'array', items: CONTEST_SCHEMA },
        seasonsUnavailable: { type: 'boolean' },
        error: ERROR_SCHEMA,
      }, required: ['ok'] },
      render: (_args, value) => renderResult(value, (result) => (result.contests ? formatContests(result) : formatCompetitions(result))),
    },
    async execute(args, exec) {
      try {
        if (args.view === undefined || args.view === 'seasons') {
          return toToolValue({ ok: true, baseUrl: client.baseUrl, ...await client.listCompetitions(args, { signal: exec.signal }) });
        }
        if (args.view !== 'contests') return toToolValue(fail(`unsupported view "${args.view}". Use seasons or contests.`));
        if (args.status !== undefined) return toToolValue(fail('status filters the seasons view only. The contests view lists every contest with its status.'));
        const table = await readCompetitionTable(client, exec);
        return toToolValue({ ok: true, baseUrl: client.baseUrl, view: 'contests', total: table.items.length, contests: table.items,
          ...(table.seasonsUnavailable ? { seasonsUnavailable: true } : {}) });
      } catch (error) { return errorValue(error); }
    },
  };
}

export function createCompetitionDetailTool(client) {
  return {
    name: 'playground_get_competition',
    description: 'Read one platform hackathon season by the numeric id from the default seasons view of playground_list_competitions. It returns status, dates, completion threshold, and challenge ids. A contest id from view contests is not a numeric id. List that contest with playground_list_challenges and its competition, period, and group. Use this season slug as the season filter of playground_list_challenges only for this hackathon season, never to select a period.',
    parameters: { type: 'object', properties: {
      competition_id: { type: 'integer', description: 'Numeric id from the default seasons view of playground_list_competitions. A contest id from view contests is not accepted.' },
    }, required: ['competition_id'] },
    output: {
      schema: { type: 'object', properties: {
        ok: { type: 'boolean' }, baseUrl: { type: 'string' }, ...COMPETITION_PROPERTIES, error: ERROR_SCHEMA,
      }, required: ['ok'] },
      render: (_args, value) => renderResult(value, formatCompetition),
    },
    async execute(args, exec) {
      try {
        return toToolValue({ ok: true, baseUrl: client.baseUrl, ...await client.getCompetition(args.competition_id, { signal: exec.signal }) });
      } catch (error) { return errorValue(error); }
    },
  };
}

const CARD_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    titleZh: { type: 'string' },
    discipline: { type: 'string' },
    difficulty: { type: 'number' },
    attempts: { type: 'integer' },
    origin: { type: 'string' },
    status: { type: 'string' },
    startsAt: { type: 'string' },
    endsAt: { type: 'string' },
    deadline: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    hasContent: { type: 'boolean' },
  },
  required: ['id', 'title'],
};

const RESOURCE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    kind: { type: 'string' },
    description: { type: 'string' },
    role: { type: 'string' },
    source: { type: 'string' },
  },
};

const LIST_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    baseUrl: { type: 'string' },
    total: { type: 'integer' },
    page: { type: 'integer' },
    perPage: { type: 'integer' },
    pages: { type: 'integer' },
    hasMore: { type: 'boolean' },
    items: { type: 'array', items: CARD_SCHEMA },
    missing: { type: 'integer' },
    pageSignature: { type: 'string' },
    order: { type: 'string', enum: ['official', 'attempts', 'newest'] },
    overviewOnly: { type: 'boolean' },
    filtered: { type: 'boolean' },
    competition: CONTEST_SCHEMA,
    period: {
      type: 'object',
      properties: { slug: { type: 'string' }, count: { type: 'integer' }, groupedCount: { type: 'integer' } },
      required: ['slug', 'count'],
    },
    error: ERROR_SCHEMA,
  },
  required: ['ok'],
};

const DETAIL_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    baseUrl: { type: 'string' },
    ...CARD_SCHEMA.properties,
    content: { type: 'string' },
    contentGated: { type: 'boolean' },
    maxContentChars: { type: 'integer' },
    resources: { type: 'array', items: RESOURCE_SCHEMA },
    reviewStatus: { type: 'string' },
    submittedBy: { type: 'string' },
    armiId: { type: 'string' },
    error: ERROR_SCHEMA,
  },
  required: ['ok'],
};

// The argument rules of a built-in contest read, each failing with its own reason. The catalog refuses these
// combinations too, but with the workbench's Chinese selector messages and no reason. It keeps the period and
// group checks that need the official schedule.
function contestArgumentFailure(args) {
  const competition = findCompetition(args.competition);
  const isOverview = isOverviewCompetitionId(args.competition);
  const copy = 'Copy competition, period, and group from playground_list_competitions with view contests.';
  if (args.competition !== undefined && !competition && !isOverview) {
    return fail(`Unknown competition "${args.competition}". ${copy}`, 'invalid_argument', 'unknown_competition');
  }
  if (args.period !== undefined && !competition && !isOverview) return fail(`period requires competition. ${copy}`, 'invalid_argument', 'period_needs_competition');
  if (args.period !== undefined && !competition?.periods) {
    return fail(`Competition ${competition?.id ?? args.competition} has no periods. List it with competition only.`, 'invalid_argument', 'competition_has_no_periods');
  }
  if (args.group !== undefined && args.period === undefined && !GROUPED_COMPETITION_IDS.includes(competition?.id)) {
    const noGroups = isOverview || Boolean(competition && !competition.periods);
    return fail(noGroups
      ? `Competition ${competition?.id ?? args.competition} has no official groups. List it with competition only.`
      : `group requires period. ${copy}`, 'invalid_argument', noGroups ? 'competition_has_no_groups' : 'group_needs_period');
  }
  const perPage = args.per_page;
  if (perPage !== undefined && !(Number.isInteger(perPage) && perPage >= 1 && perPage <= CHALLENGE_PAGE_SIZE_MAX)) {
    return fail(`per_page must be an integer from 1 to ${CHALLENGE_PAGE_SIZE_MAX}.`);
  }
  return undefined;
}

// The order a contest page is in. A period, a group, or fixed challenge ids keep the official order unless sorted
// by attempts. A contest read by tag or season is the platform list, newest first.
function contestOrder(args) {
  if (args.sort === 'attempts') return 'attempts';
  const found = findCompetition(args.competition);
  return found?.select?.tag || found?.select?.season ? 'newest' : 'official';
}

export function createListTool(client) {
  const { catalog } = createCatalog({ client });
  return {
    name: 'playground_list_challenges',
    description: 'List Playground challenges. Without competition, period, and group, this searches the platform challenge list with search, discipline, origin, season, sort, and paging. season filters a hackathon season. It does not select a period of 玻尔AI产品周赛 or any other period contest. When the user names a built-in contest or a period, call playground_list_competitions with view contests first and copy competition, period, and group from that result. Do not invent them. With competition, this lists that contest through the workbench catalog. period narrows it to one period, and group to one official group of that period, including pages after the first. A contest without periods can carry its own official groups, and group then selects one of them without period. With the default sort, a period, a group, or a contest with fixed challenges keeps the official order. sort attempts orders the rows by attempts instead. A contest read by tag or season follows the platform list, newest first. order in the result says which order a page is in. The first page includes the contest with each period\'s count, groupedCount, and groups, or with the contest\'s own groups when it has no periods. A contest group carries key, labelZh when known, and count, the number of challenges in that group. Every page of a period includes period, with that period\'s count and groupedCount. count can be greater than groupedCount when some challenges belong to no official group. One challenge can belong to several groups, so do not present the sum of the group counts as the whole period. When hasMore is true the page is part of the list. Report the tracks and counts before treating the titles as the whole set. To list every matching challenge, repeat the same arguments and the same per_page with the next page until hasMore is false. On each next page of a fixed-id list pass pageSignature from the preceding result as page_signature. If catalog_changed is returned, discard the earlier pages and restart at page 1 without page_signature. missing counts challenges that could not be read. When missing is present the list is incomplete, so read again from page 1 before saying that the list is complete. An argument error carries a reason, such as unknown_competition, period_needs_competition, competition_has_no_periods, group_needs_period, or competition_has_no_groups for a contest that has neither periods nor official groups. A period the fresh official schedule cannot provide fails with reason period_not_available. A group the fresh official schedule cannot provide right now fails with reason group_not_available. That reason means the fresh schedule cannot provide this classification at this moment. A stale or bundled schedule fails without that reason. A contest whose own groups could not be refreshed carries groupsStale, and a group of it fails without a reason, because the grouping that is missing may still contain that group; read again before deciding the group is gone. The failure is an error, not an empty list. per_page is 1 to 50. This tool itself does not recommend challenges. This tool only reads. It does not open a conversation, delegate work, or submit.',
    parameters: {
      type: 'object',
      properties: {
        competition: {
          type: 'string',
          description: `Contest id copied from playground_list_competitions with view contests (built-in ids such as ${COMPETITION_IDS.slice(0, 3).join(', ')}, or auto-discovered overview:<id>). Omit it for a platform search.`,
        },
        period: {
          type: 'string',
          description: 'Period slug copied from that contest\'s periods. Requires competition. Omit it to list every period of the contest.',
        },
        group: {
          type: 'string',
          description: 'Group key copied from the chosen period\'s groups, or from the contest\'s own groups when the contest has no periods. A contest with periods requires period. Omit it to list the whole period or contest.',
        },
        search: {
          type: 'string',
          description: 'Free-text search over English and Chinese challenge titles.',
        },
        discipline: {
          type: 'string',
          description: 'Discipline key filter (for example hep, cond-mat). Discover keys from the returned rows.',
        },
        origin: {
          type: 'string',
          enum: ['community', 'hackathon', 'benchmark', 'arena'],
          description: 'Challenge origin filter.',
        },
        season: {
          type: 'string',
          description: 'Hackathon season slug, from the seasons view of playground_list_competitions or a contests view row shown as season=<slug>. It does not select a period.',
        },
        sort: {
          type: 'string',
          enum: ['newest', 'attempts'],
          description: 'Sort order. Defaults to newest.',
        },
        page: {
          type: 'integer',
          description: '1-based page number. Defaults to 1.',
        },
        page_signature: { type: 'string', description: 'Copy pageSignature from the preceding fixed-id page when continuing. Omit on a new read.' },
        per_page: {
          type: 'integer',
          description: 'Rows per page, 1-50. Defaults to 10 for a platform search and 12 for a contest, period, or group. Keep it the same on every page of one list.',
        },
      },
    },
    output: {
      schema: LIST_OUTPUT_SCHEMA,
      render: (_args, value) => renderResult(value, (result) => (result.order ? formatContestList(result) : formatList(result))),
    },
    async execute(args, exec) {
      try {
        if (args.competition === undefined && args.period === undefined && args.group === undefined) {
          const result = await client.listChallenges({
            search: args.search,
            discipline: args.discipline,
            origin: args.origin,
            season: args.season,
            sort: args.sort,
            page: args.page,
            perPage: args.per_page,
          }, { signal: exec.signal });
          return toToolValue({ ok: true, baseUrl: client.baseUrl, ...result });
        }
        const failure = contestArgumentFailure(args);
        if (failure) return toToolValue(failure);
        const result = await catalog({
          competition: args.competition,
          period: args.period,
          group: args.group,
          search: args.search,
          discipline: args.discipline,
          origin: args.origin,
          sort: args.sort,
          page: args.page,
          per_page: args.per_page,
          page_signature: args.page_signature,
        }, exec);
        if (result.ok === false) return toToolValue(result);
        const competition = result.competition ?? result.competitionTable?.find((item) => item.id === args.competition);
        if (isOverviewCompetitionId(args.competition) && !competition) {
          return toToolValue(fail(`Unknown competition "${args.competition}". Copy competition, period, and group from playground_list_competitions with view contests.`, 'invalid_argument', 'unknown_competition'));
        }
        return toToolValue({ ok: true, baseUrl: client.baseUrl, ...result.challenges,
          order: contestOrder(args),
          ...(result.overviewOnly ? { overviewOnly: true } : {}),
          ...(cleanString(args.search) || args.discipline || args.origin ? { filtered: true } : {}),
          ...(competition ? { competition } : {}),
          ...(result.periodCounts ? { period: { slug: args.period, ...result.periodCounts } } : {}) });
      } catch (error) {
        return errorValue(error);
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'List Playground challenges',
      kind: 'read',
      ...(args?.search ? { rawInput: args.search } : {}),
    }),
  };
}

export function createDetailTool(client) {
  return {
    name: 'playground_get_challenge',
    description: 'Read one challenge from the Playground platform by id: title, metadata, bundled resources, and the full markdown problem statement (bounded by max_content_chars). Use playground_list_challenges first to obtain an id.',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Exact challenge id returned by playground_list_challenges.',
        },
        max_content_chars: {
          type: 'integer',
          description: 'Maximum problem-statement characters to return, 1000-50000. Defaults to 12000.',
        },
      },
      required: ['id'],
    },
    output: {
      schema: DETAIL_OUTPUT_SCHEMA,
      render: (_args, value) => renderResult(value, (detail) => formatChallenge(
        { ...detail, resources: detail.resources ?? [] },
        { maxContentChars: detail.maxContentChars },
      )),
    },
    async execute(args, exec) {
      try {
        const requested = Number(args.max_content_chars);
        const maxContentChars = Number.isFinite(requested)
          ? Math.max(1000, Math.min(50000, Math.floor(requested)))
          : 12000;
        const detail = await client.getChallenge(args.id, { signal: exec.signal });
        return toToolValue({ ok: true, baseUrl: client.baseUrl, ...detail, maxContentChars });
      } catch (error) {
        return errorValue(error);
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Read Playground challenge',
      kind: 'read',
      ...(args?.id ? { rawInput: args.id } : {}),
    }),
  };
}
