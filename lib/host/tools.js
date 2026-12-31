import { createCompetitionDetailTool, createCompetitionListTool, createDetailTool, createListTool } from './tools/catalog.js';
import { createGetAttemptTool, createListAttemptsTool, createMyAttemptsTool } from './tools/attempts.js';
import { namedToolPresentation } from './tools/shared.js';

export { registerTaskTools } from './tools/tasks.js';

export function registerReadOnlyTools(ctx, client, overview) {
  [
    createListTool(client), createDetailTool(client), createListAttemptsTool(client),
    createGetAttemptTool(client),
    createCompetitionListTool(client), createCompetitionDetailTool(client), createMyAttemptsTool(client, overview),
  ].forEach((tool) => {
    tool.output.presentationMeta = namedToolPresentation(tool.name);
    ctx.tools.register(tool);
  });
}
