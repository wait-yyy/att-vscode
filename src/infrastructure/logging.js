'use strict';

function redact(message) {
  return String(message)
    .replace(/\b(https?:\/\/)([^/\s@]+@)/gi, '$1[已隐藏]@')
    .replace(/(https?:\/\/[^\s?#）]+)\?[^\s）]*/gi, '$1?[已隐藏]')
    .replace(/((?:set-cookie|cookie|authorization|x-api-key|api[_-]?key|password|access[_-]?token|token|secret|session[_-]?id|credential)["']?\s*[:=]\s*)[^\r\n]*/gi, '[已隐藏]')
    .replace(/\b(Bearer\s+|sk-)[\w.-]+/gi, '[已隐藏]');
}

module.exports = { redact };
