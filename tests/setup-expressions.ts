// Standalone n8n-workflow 3.7+ expects its host to supply the expression evaluator.
// Only the local test runner uses this setup. Container tests use n8n's own runtime.
const { Expression } = require('n8n-workflow');
const { Tournament } = require('@n8n/tournament');
Expression.registerLegacyEvaluator(Tournament);
