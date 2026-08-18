const { parseModelJson } = require('./model-json-parser');
const { normalizeWorkflowData } = require('./workflow-normalizer');

async function parseWorkflowResponse(rawResponse, options = {}) {
    const repair = typeof options.repair === 'function' ? options.repair : null;
    let response = String(rawResponse || '');
    let parsed;

    try {
        parsed = parseModelJson(response);
    } catch (error) {
        if (!repair) throw error;
        response = String(await repair(response, 'syntax', error) || '');
        parsed = parseModelJson(response);
    }

    try {
        return normalizeWorkflowData(parsed, options.context || {});
    } catch (error) {
        if (!repair) throw error;
        response = String(await repair(response, 'schema', error) || '');
        return normalizeWorkflowData(parseModelJson(response), options.context || {});
    }
}

module.exports = { parseWorkflowResponse };
