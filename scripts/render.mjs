export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const modPath = mod => `/mods/${mod.id}/`;
const modTitle = ({ title, titleVariant }) => {
  const suffix = ` ${titleVariant}`;
  if (!titleVariant || !title.endsWith(suffix)) return escapeHtml(title);
  return `${escapeHtml(title.slice(0, -suffix.length))} <span class="mod-title-variant" data-variant="${escapeHtml(titleVariant)}">${escapeHtml(titleVariant)}</span>`;
};
const intro = info => `<p>${escapeHtml(info.summary)}</p>${info.introNote ? `<p>${escapeHtml(info.introNote)}</p>` : ''}`;

const photo = (mod, includeGallery = false) => {
  if (!mod?.image) return '<div class="photo-placeholder">Photo Coming Soon</div>';
  const img = (src, alt) => {
    const image = `<img class="mod-photo" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
    if (mod.photoTreatment === 'screenshot-grade') return `<div class="graded-photo-frame">${image}</div>`;
    return mod.photoTreatment === 'dcs-crop' ? `<div class="dcs-photo-frame">${image}</div>` : image;
  };
  return img(mod.image, mod.imageAlt || mod.title) + (includeGallery && mod.imageGallery?.length
    ? `<div class="photo-gallery">${mod.imageGallery.map(item => `<figure>${img(item.image, item.caption)}</figure>`).join('')}</div>` : '');
};
const facts = info => `<dl class="facts">${(info.facts || []).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`;
const download = mod => mod.status !== 'under-development' && mod.github ? `<a class="button primary" href="${escapeHtml(mod.github.downloadUrl)}">Download Now</a>` : '';
const actions = (mod, quick = false) => `<div class="actions">${quick ? `<a class="button" href="${modPath(mod)}" data-quick-look="${mod.id}" aria-haspopup="dialog">Quick Look</a>` : ''}${download(mod)}<a class="button" href="${modPath(mod)}">More Info</a></div>`;
const formatDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const releaseMetadata = (mod, info) => {
  const label = mod.version && mod.showVersion !== false ? `<p class="version">Version ${escapeHtml(mod.publicVersion ?? mod.version)}</p>` : '';
  const latest = (info.changelog ?? []).reduce((date, entry) => entry.date > date ? entry.date : date, info.releaseDate ?? '');
  return label + (latest ? `<p class="last-updated">Last updated <time datetime="${escapeHtml(latest)}">${escapeHtml(formatDate(latest))}</time></p>` : '');
};
const detailImages = items => items?.length
  ? `<div class="photo-gallery">${items.map(item => `<figure><img class="mod-photo" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.caption)}" loading="lazy" decoding="async">${item.credit ? `<figcaption>${escapeHtml(item.credit)}</figcaption>` : ''}</figure>`).join('')}</div>` : '';
const detailGallery = info => info.detailGallery?.length
  ? `<section class="detail-gallery"><h2>${escapeHtml(info.detailGalleryHeading || 'Model profiles and research')}</h2>${info.detailGalleryIntro ? `<p>${escapeHtml(info.detailGalleryIntro)}</p>` : ''}${detailImages(info.detailGallery)}</section>` : '';
const extraSections = sections => (sections ?? []).map(section => `<section><h2>${escapeHtml(section.title)}</h2>${(section.paragraphs ?? []).map(text => `<p>${escapeHtml(text)}</p>`).join('')}${detailImages(section.gallery)}</section>`).join('');
const installation = info => info.installation?.length || info.installationSections?.length
  ? `<section><h2>Installation</h2>${(info.installation ?? []).map(text => `<p>${escapeHtml(text)}</p>`).join('')}${(info.installationSections ?? []).map(section => `<h3>${escapeHtml(section.title)}</h3>${section.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('')}`).join('')}</section>` : '';
const links = items => `<ul>${items.map(item => `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.label)}</a></li>`).join('')}</ul>`;
const history = info => info.history?.paragraphs?.length
  ? `<section><h2>Brief history</h2>${info.history.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('')}${detailImages(info.history.gallery)}${info.history.references?.length ? links(info.history.references) : ''}</section>` : '';
const payload = info => info.payloadNotes?.length
  ? `<section><h2>Warhead and ammunition</h2>${info.payloadNotes.map(text => `<p>${escapeHtml(text)}</p>`).join('')}${detailImages(info.payloadGallery)}</section>` : '';
const animation = item => item
  ? `<section><h2>${escapeHtml(item.title)}</h2><picture><source media="(prefers-reduced-motion: reduce)" srcset="${escapeHtml(item.poster)}"><img class="mod-photo" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.description)}" width="640" height="360" loading="lazy" decoding="async"></picture></section>` : '';
const credits = info => info.credits?.length || info.references?.length
  ? `<section><h2>Credits and references</h2>${(info.credits ?? []).map(text => `<p>${escapeHtml(text)}</p>`).join('')}${info.references?.length ? links(info.references) : ''}</section>` : '';
const changelog = info => info.changelog?.length
  ? `<section class="changelog"><h2>Change Log</h2>${info.changelog.map(entry => `<h3><time datetime="${escapeHtml(entry.date)}">${escapeHtml(formatDate(entry.date))}</time>${entry.version ? ` · Version ${escapeHtml(entry.version)}` : ''}</h3><ul>${entry.items.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>`).join('')}</section>` : '';

const catalogCategories = [['ballistic-missiles', 'Ballistic Missiles'], ['artillery', 'Artillery'], ['drones', 'Drones'], ['sam-shorad', 'SAM/SHORAD'], ['naval', 'Naval'], ['insurgent', 'Insurgent']];

export function renderCategoryNavigation(mods, liveries = []) {
  const entries = mods.filter(mod => mod.statusConfirmed && ['released', 'alpha', 'release-candidate'].includes(mod.status));
  const jumpLinks = catalogCategories.filter(([category]) => entries.some(mod => mod.category === category)).map(([category, label]) => `<a class="button" href="#released-${category}">${label}</a>`);
  if (liveries.length) jumpLinks.push('<a class="button" href="#liveries">Liveries</a>');
  return jumpLinks.length ? `<nav class="category-links" aria-labelledby="jump-to-section"><p id="jump-to-section" class="category-links-label">Jump to section</p>${jumpLinks.join('')}</nav>` : '';
}

export function renderCatalog(mods, info, { liveries = [], includeNavigation = true } = {}) {
  const entries = mods.filter(mod => mod.statusConfirmed && ['released', 'alpha', 'release-candidate'].includes(mod.status));
  const navigation = includeNavigation ? renderCategoryNavigation(mods, liveries) : '';
  const cards = items => `<div class="catalog">${items.map(mod => {
    const details = info[mod.id];
    const titleTag = mod.category ? 'h4' : 'h3';
    return `<article>${photo(mod)}<${titleTag}>${modTitle(mod)}</${titleTag}><p class="card-summary">${escapeHtml(details.summary)}</p>${releaseMetadata(mod, details)}${actions(mod, true)}</article>`;
  }).join('')}</div>`;
  const content = catalogCategories.map(([category, label]) => {
    const items = entries.filter(mod => mod.category === category);
    return items.length ? `<div class="catalog-category" id="released-${category}"><div class="category-band"><h3 class="category-heading">${label}</h3><span class="category-count">${items.length} ${items.length === 1 ? 'mod' : 'mods'}</span></div>${cards(items)}</div>` : '';
  }).join('') + (entries.some(mod => !mod.category) ? cards(entries.filter(mod => !mod.category)) : '');
  const released = entries.length ? `<section id="released-mods" aria-labelledby="released-mods-title"><h2 id="released-mods-title" class="release-heading">Released Mods</h2>${content}</section>` : '';
  return navigation + released;
}

const liveryActions = (livery, quick = false) => `<div class="actions">${download(livery)}${quick ? `<button class="button" type="button" data-quick-look="${escapeHtml(livery.id)}" aria-haspopup="dialog">Quick Look</button>` : ''}</div>`;

export function renderLiveries(liveries) {
  if (!liveries.length) return '';
  const aircraft = [...new Set(liveries.map(livery => livery.aircraft))];
  const categories = aircraft.map(type => {
    const cards = liveries.filter(livery => livery.aircraft === type).map(livery =>
      `<article>${photo(livery)}<h4>${escapeHtml(livery.title)}</h4>${liveryActions(livery, true)}</article>`
    ).join('');
    return `<div class="catalog-category"><div class="category-band"><h3 class="category-heading">${escapeHtml(type)}</h3></div><div class="catalog">${cards}</div></div>`;
  }).join('');
  return `<section id="liveries" aria-labelledby="liveries-title"><h2 id="liveries-title" class="release-heading">Liveries</h2>${categories}</section>`;
}

export function renderLiveryQuickLooks(liveries) {
  return liveries.map(livery =>
    `<template id="quick-${escapeHtml(livery.id)}"><p class="kicker">${escapeHtml(livery.aircraft)} Livery</p><h2 id="quick-title-${escapeHtml(livery.id)}">${escapeHtml(livery.title)}</h2>${livery.quickLookNote ? `<p>${escapeHtml(livery.quickLookNote)}</p>` : ''}${photo(livery, true)}${liveryActions(livery)}</template>`
  ).join('\n');
}

export function renderQuickLooks(mods, info) {
  return mods.filter(m => m.statusConfirmed && m.status !== 'under-development').map(mod => {
    const details = info[mod.id];
    return `<template id="quick-${mod.id}"><p class="kicker">${escapeHtml(details.type)}</p><h2 id="quick-title-${mod.id}">${modTitle(mod)}</h2>${releaseMetadata(mod, details)}${photo(mod, true)}${intro(details)}${facts(details)}${actions(mod)}</template>`;
  }).join('\n');
}

export function renderDetail(mod, info, launchReady) {
  const indexing = launchReady ? '' : '<meta name="robots" content="noindex,nofollow">';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${indexing}<title>${escapeHtml(mod.title)} · TPG Mods</title><link rel="stylesheet" href="/assets/site.css"></head>
<body><main class="page-shell detail-page"><nav><a href="/">← All mods</a></nav><header><p class="kicker">${escapeHtml(info.type)}</p><h1>${modTitle(mod)}</h1>${intro(info)}${releaseMetadata(mod, info)}${download(mod)}</header>
${photo(mod, true)}
${animation(info.animation)}
<section><h2>Quick facts</h2>${facts(info)}</section>
${installation(info)}
<section><h2>Usage notes</h2>${info.notes.map(note => `<p>${escapeHtml(note)}</p>`).join('')}${mod.sourceFilename ? `<p>Package: ${escapeHtml(mod.sourceFilename)}</p>` : ''}</section>
${extraSections(info.usageSections)}
${history(info)}
${payload(info)}
${extraSections(info.payloadSections)}
${detailGallery(info)}
${credits(info)}
${changelog(info)}
</main></body></html>`;
}
