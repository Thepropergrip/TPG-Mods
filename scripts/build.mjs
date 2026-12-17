import { cp, mkdir, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { at, project, readJson, writeJson } from './lib.mjs';
import { check } from './check.mjs';
import { loadStats } from './stats.mjs';
import { renderCatalog, renderCategoryNavigation, renderQuickLooks, renderDetail, renderLiveries, renderLiveryQuickLooks } from './render.mjs';
const siteStyleBuild = createHash('sha256').update(await readFile(at('site/assets/site.css'))).digest('hex').slice(0, 16);
function renderTopbar() {
  return `<header class="topbar">
  <nav class="topbar-inner" aria-label="Main navigation">
    <a class="topbar-brand" href="/">TPG Mods</a>
    <div class="topbar-contact">
      <a class="topbar-liveries" href="/#liveries">Liveries</a>
      <a class="topbar-discord" href="https://discord.gg/A9WzsQEZ8" target="_blank" rel="noopener noreferrer" aria-label="Join TPG DCS Mods and Tools on Discord (opens in a new tab)"><img src="/assets/discord-symbol-blurple.svg" width="24" height="18" alt="" aria-hidden="true">Discord</a>
      <a class="topbar-email" href="mailto:Thepropergrip@gmail.com"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="2"/><path d="M7.76 7.76a6 6 0 0 0 0 8.48m8.48-8.48a6 6 0 0 1 0 8.48M4.93 4.93a10 10 0 0 0 0 14.14m14.14-14.14a10 10 0 0 1 0 14.14"/></svg>Email us</a>
      <a class="topbar-portal" href="/testing/"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 3h6M10 3v7L4.5 19a1.3 1.3 0 0 0 1.1 2h12.8a1.3 1.3 0 0 0 1.1-2L14 10V3M8 14h8"/><path d="M10 17h.01M14 18h.01"/></svg>Testing Portal</a>
    </div>
  </nav>
</header>`;
}

function withFooter(html) {
  return html.replace('href="/assets/site.css"', `href="/assets/site.css?build=${siteStyleBuild}"`).replace('</body>', '<footer class="site-footer"><p>TPG Mods is an independent project and is not affiliated with, endorsed by, or sponsored by Eagle Dynamics or any other company represented in these mods. DCS World (Digital Combat Simulator) and all other third-party names, logos, and trademarks belong to their respective owners.</p></footer></body>');
}

await check();
// This fixed path is always inside this checkout, never user input.
await rm(at('dist'), { recursive: true, force: true });
await mkdir(at('dist'), { recursive: true });
await cp(at('site'), at('dist'), { recursive: true });
// Version the entire portal module graph together. Existing browser caches must
// not pair a new page with an older updater or kneeboard module.
const portalAssets=(await readdir(at('site/testing'))).filter(n=>/\.(js|css)$/.test(n)).sort();
const portalHash=createHash('sha256');
for(const name of portalAssets)portalHash.update(name+'\0').update(await readFile(at('site/testing',name)));
const portalBuild=portalHash.digest('hex').slice(0,16);
for(const name of portalAssets.filter(n=>n.endsWith('.js'))){
 const source=await readFile(at('site/testing',name),'utf8');
 await writeFile(at('dist/testing',name),source.replace(/(from\s+['"])(\.\/[^'"]+\.js)(['"])/g,'$1$2?build='+portalBuild+'$3'));
}
await writeFile(at('dist/testing/index.html'),(await readFile(at('site/testing/index.html'),'utf8')).replace(/(\/testing\/portal\.(?:js|css))(["'])/g,'$1?build='+portalBuild+'$2'));
await writeFile(at('dist/404.html'), withFooter(await readFile(at('dist/404.html'), 'utf8')));
const config = await project();
if (!config.launchReady) {
  await writeFile(at('dist/robots.txt'), 'User-agent: *\nDisallow: /\n');
  await writeFile(at('dist/_headers'), (await readFile(at('site/_headers'), 'utf8')) + '\n/*\n  X-Robots-Tag: noindex, nofollow\n');
}
const mods = await readJson(at('data/mods.json'));
const info = await readJson(at('data/mod-info.json'));
const liveries = await readJson(at('data/liveries.json'));
const publicMods = mods.filter(m => m.statusConfirmed && m.status !== 'under-development');
for (const mod of publicMods) {
  if (!info[mod.id]?.facts?.length) throw new Error(`Missing quick facts for ${mod.id}`);
  await mkdir(at('dist/mods', mod.id), { recursive: true });
  await writeFile(at('dist/mods', mod.id, 'index.html'), withFooter(renderDetail(mod, info[mod.id], config.launchReady).replace('<body>', `<body>${renderTopbar()}`)));
}
const index = await readFile(at('dist/index.html'), 'utf8');
await writeFile(at('dist/index.html'), withFooter(index.replace('<body>', `<body>${renderTopbar()}`).replace('<!-- CATEGORY_NAVIGATION -->', renderCategoryNavigation(mods, liveries)).replace('<!-- MOD_CATALOG -->', renderCatalog(mods, info, { liveries, includeNavigation: false }) + renderLiveries(liveries)).replace('<!-- QUICK_LOOK_TEMPLATES -->', renderQuickLooks(mods, info) + renderLiveryQuickLooks(liveries))));
await writeJson(at('dist/data/mods.json'), publicMods.map(({ publicVersion, ...mod }) => ({ ...mod, version: publicVersion ?? mod.version })));
await writeJson(at('dist/data/downloads.json'), await loadStats(config));
console.log('Built dist/. Visitor design can replace site/ later.');
