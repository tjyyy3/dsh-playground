import { presentationMeta } from '../views.js';

export const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    status: { type: 'integer' },
    reason: { type: 'string' },
  },
  required: ['code', 'message'],
};

export function namedToolPresentation(name) {
  return (args, value) => ({ ...presentationMeta(args, value), playgroundToolName: name });
}
