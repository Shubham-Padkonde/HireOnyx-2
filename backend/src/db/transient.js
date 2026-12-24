// Only known temporary connection failures qualify. Authentication, TLS,
// schema and permission errors must keep their normal failure paths.
const transientCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE',
  '08001', '08006', '57P01', '57P02', '57P03', '53300',
]);
// pg and pg-pool report some connection failures without an error code.
const transientMessages = new Set([
  'Connection terminated unexpectedly', 'Connection terminated due to connection timeout',
  'timeout exceeded when trying to connect', 'timeout expired', 'Query read timeout',
]);

function isTransientConnection(error) {
  return error.code ? transientCodes.has(error.code) : transientMessages.has(error.message);
}

module.exports = { isTransientConnection };
