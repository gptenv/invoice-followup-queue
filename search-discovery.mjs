export function registerSearchDiscovery(app, paths) {
  app.get('/robots.txt', c => c.text(
    'Sitemap: ' + new URL('/sitemap.txt', c.req.url).href + '\n',
  ));

  app.get('/sitemap.txt', c => c.text(
    paths.map(path => new URL(path, c.req.url).href).join('\n') + '\n',
  ));

  app.get('/:proof{[a-f0-9]+\\.txt}', c => {
    const key = c.env?.INDEXNOW_KEY;
    if (!/^[a-f0-9]{32}$/.test(key ?? '') || c.req.param('proof') !== key + '.txt') {
      return c.notFound();
    }
    return c.text(key + '\n', 200, { 'Cache-Control': 'no-store' });
  });
}
