import dns from 'dns';
import net from 'net';
import axios from 'axios';
import { bootstrap } from 'global-agent';

// Prefer IPv4 and disable Happy Eyeballs dual-stack lookup stalls
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

// Only bootstrap global-agent when its proxy env vars are configured;
// otherwise keep Node's default keep-alive http(s).globalAgent intact.
const proxyEnvPrefix =
  typeof process.env.GLOBAL_AGENT_ENVIRONMENT_VARIABLE_NAMESPACE === 'string'
    ? process.env.GLOBAL_AGENT_ENVIRONMENT_VARIABLE_NAMESPACE
    : 'GLOBAL_AGENT_';
const hasGlobalAgentProxy = Boolean(
  process.env[`${proxyEnvPrefix}HTTP_PROXY`] ||
  process.env[`${proxyEnvPrefix}HTTPS_PROXY`]
);
if (hasGlobalAgentProxy) {
  bootstrap();
}

const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 500;

const DNS_OR_CONNECT_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'EAI_FAIL',
  'ENOTFOUND',
  'ECONNREFUSED',
]);

const TRANSIENT_NETWORK_ERROR_CODES = new Set([
  ...DNS_OR_CONNECT_ERROR_CODES,
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ERR_SOCKET_CLOSED',
]);

const SAFE_RETRY_METHODS = new Set(['get', 'head', 'options']);

const isRetryableError = (error) => {
  if (!error || error.response) return false;
  const code = error.code || error.cause?.code;
  if (!code) return false;
  const method = (error.config?.method || 'get').toLowerCase();
  if (SAFE_RETRY_METHODS.has(method)) {
    return TRANSIENT_NETWORK_ERROR_CODES.has(code);
  }
  // For non-idempotent requests (e.g. POST), only retry before a connection is established
  return DNS_OR_CONNECT_ERROR_CODES.has(code);
};

const http = axios.create({
  timeout: 15000,
});

http.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    if (!config || !isRetryableError(error)) {
      return Promise.reject(error);
    }

    config.__retryCount = (config.__retryCount || 0) + 1;
    if (config.__retryCount > MAX_RETRIES) {
      return Promise.reject(error);
    }

    const delay = BASE_RETRY_DELAY_MS * Math.pow(2, config.__retryCount - 1);
    const code = error.code || error.cause?.code || error.message;
    console.warn(
      `[http] Retry ${config.__retryCount}/${MAX_RETRIES} for ${config.url} after ${code} (waiting ${delay}ms)`
    );
    await new Promise((resolve) => setTimeout(resolve, delay));
    return http(config);
  }
);

export default http;
