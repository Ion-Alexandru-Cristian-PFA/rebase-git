export function contentSecurityPolicy(webSocketSource: string) {
  return `default-src 'self'; base-uri 'none'; connect-src 'self' ${webSocketSource}; form-action 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'`;
}
