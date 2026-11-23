import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API } from 'typescript/unstable/sync';
import * as ts from 'typescript/unstable/ast';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readmePath = path.join(root, 'README.md');
const packagePath = path.join(root, 'package.json');

const sourcePaths = {
  navbar: 'src/components/Navbar.tsx',
  hero: 'src/components/Hero.tsx',
  about: 'src/components/About.tsx',
  skills: 'src/components/Skills.tsx',
  projects: 'src/components/Projects.tsx',
  contact: 'src/components/Contact.tsx',
  footer: 'src/components/Footer.tsx',
};

const markers = {
  profile: ['<!-- README:profile:start -->', '<!-- README:profile:end -->'],
  skills: ['<!-- README:skills:start -->', '<!-- README:skills:end -->'],
  projects: ['<!-- README:projects:start -->', '<!-- README:projects:end -->'],
  contact: ['<!-- README:contact:start -->', '<!-- README:contact:end -->'],
};

const socialHosts = {
  'github.com': 'GitHub',
  'linkedin.com': 'LinkedIn',
  'discord.com': 'Discord',
  'facebook.com': 'Facebook',
  'x.com': 'X',
  'twitter.com': 'X',
  'wa.me': 'WhatsApp',
};

const portfolioPackages = [
  ['react', 'React'],
  ['typescript', 'TypeScript'],
  ['vite', 'Vite'],
  ['tailwindcss', 'Tailwind CSS'],
  ['@tailwindcss/vite', 'Tailwind CSS'],
  ['lucide-react', 'Lucide Icons'],
  ['motion', 'Motion'],
  ['@emailjs/browser', 'EmailJS'],
  ['@google/genai', 'Google GenAI'],
];

function walk(node, visit) {
  if (!node) return;
  visit(node);
  ts.visitEachChild(node, (child) => {
    if (child) walk(child, visit);
    return child;
  });
}

function findNode(root, predicate) {
  let found;
  walk(root, (node) => {
    if (!found && predicate(node)) found = node;
  });
  return found;
}

function collectNodes(root, predicate) {
  const found = [];
  walk(root, (node) => {
    if (predicate(node)) found.push(node);
  });
  return found;
}

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) return node;
  return undefined;
}

function attributeNodes(node) {
  return openingOf(node)?.attributes?.properties ?? [];
}

function attributeValue(node) {
  if (!node) return undefined;
  if (typeof node.text === 'string') return node.text;
  if (ts.isJsxExpression(node) && isStringLike(node.expression)) return node.expression.text;
  return undefined;
}

function attribute(node, name) {
  for (const prop of attributeNodes(node)) {
    if (ts.isJsxAttribute(prop) && prop.name?.text === name) {
      return attributeValue(prop.initializer);
    }
  }
  return undefined;
}

function normalizeSpace(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

function jsxText(node) {
  let text = '';
  walk(node, (child) => {
    if (ts.isJsxText(child)) text += child.text;
    if (ts.isJsxExpression(child) && isStringLike(child.expression)) {
      text += child.expression.text;
    }
  });
  return normalizeSpace(text);
}

function isStringLike(node) {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

function stringValue(node) {
  return isStringLike(node) ? node.text : undefined;
}

function variableInitializer(source, name) {
  const declaration = findNode(
    source,
    (node) => ts.isVariableDeclaration(node) && node.name?.text === name,
  );
  if (!declaration?.initializer) {
    throw new Error(`Could not find the "${name}" data in ${source.fileName}.`);
  }
  return declaration.initializer;
}

function stringArray(node, label) {
  if (!ts.isArrayLiteralExpression(node)) {
    throw new Error(`Expected "${label}" to be an array literal.`);
  }
  return node.elements.map(stringValue).filter((value) => typeof value === 'string');
}

function objectFields(node) {
  if (!ts.isObjectLiteralExpression(node)) return {};
  const fields = {};
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = prop.name?.text ?? stringValue(prop.name);
    if (key) fields[key] = prop.initializer;
  }
  return fields;
}

function jsxElementById(source, id) {
  const attr = findNode(
    source,
    (node) =>
      ts.isJsxAttribute(node) &&
      node.name?.text === 'id' &&
      attributeValue(node.initializer) === id,
  );
  let parent = attr?.parent;
  while (parent && !ts.isJsxElement(parent)) parent = parent.parent;
  return parent;
}

function descendantElements(root, tagName) {
  if (!root) return [];
  return collectNodes(
    root,
    (node) =>
      (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) &&
      openingOf(node)?.tagName?.text === tagName,
  );
}

function hasDescendantTag(root, tagName) {
  return descendantElements(root, tagName).length > 0;
}

function titleCase(value) {
  return value
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function canonicalSocialLabel(host, label) {
  const platform = socialHosts[host];
  if (!platform) return undefined;
  const normalized = normalizeSpace(label);
  return normalized.toLowerCase() === platform.toLowerCase() ? platform : platform;
}

function collectSocialLinks(sources) {
  const links = new Map();
  for (const source of sources) {
    for (const anchor of descendantElements(source, 'a')) {
      const href = attribute(anchor, 'href');
      if (!href || !/^https?:\/\//u.test(href)) continue;

      let host;
      try {
        host = new URL(href).hostname.replace(/^www\./u, '');
      } catch {
        continue;
      }

      const label = canonicalSocialLabel(host, attribute(anchor, 'title'));
      if (!label || links.has(href)) continue;
      links.set(href, label);
    }
  }
  return [...links].map(([href, label]) => ({ label, href }));
}

function extractName(navbarSource, footerSource) {
  const navLinks = descendantElements(navbarSource, 'a').filter(
    (anchor) => attribute(anchor, 'href') === '#home',
  );
  const navName = navLinks.map(jsxText).find((text) => text.replace(/\./gu, '').length > 4);
  const letters = stringArray(variableInitializer(footerSource, 'nameLetters'), 'nameLetters');
  const footerName = titleCase(letters.join(''));
  return normalizeSpace(navName ?? footerName).replace(/\.$/u, '') || footerName;
}

function extractRole(footerSource, heroSource) {
  const textNode = findNode(
    footerSource,
    (node) =>
      ts.isJsxText(node) &&
      node.text.includes('|') &&
      /developer/iu.test(node.text),
  );
  const role = normalizeSpace(textNode?.text)
    .split('|')
    .map((part) => part.trim().replace(/\.$/u, ''))
    .find((part) => /developer/iu.test(part));
  if (role) return role;

  const heading = descendantElements(heroSource, 'h1')[0];
  return heading ? jsxText(heading).replace(/^I'?M\s+/iu, '') : undefined;
}

function extractLocation(footerSource) {
  const locationCard = collectNodes(
    footerSource,
    (node) =>
      ts.isJsxElement(node) &&
      hasDescendantTag(node, 'MapPin') &&
      descendantElements(node, 'span').length > 0,
  ).pop();
  const location = descendantElements(locationCard, 'span')
    .map(jsxText)
    .find((text) => text.includes(','));
  return location;
}

function extractFocus(heroSource) {
  const hero = jsxElementById(heroSource, 'home');
  const focusParagraphs = descendantElements(hero, 'p').filter((paragraph) =>
    (attribute(paragraph, 'className') ?? '').includes('font-semibold'),
  );
  for (const paragraph of focusParagraphs) {
    const focus = descendantElements(paragraph, 'span')
      .map(jsxText)
      .find((text) => text && !text.includes('→'));
    if (focus) return focus;
  }
  return undefined;
}

function extractAboutData(aboutSource) {
  const about = jsxElementById(aboutSource, 'about');
  if (!about) throw new Error('Could not find the About section in About.tsx.');

  const intro = findNode(
    about,
    (node) =>
      ts.isJsxElement(node) &&
      (attribute(node, 'className') ?? '').includes('space-y-5'),
  );
  const paragraphs = descendantElements(intro, 'p').map(jsxText).filter(Boolean);
  if (paragraphs.length < 2) {
    throw new Error('Could not read the About Me paragraphs from About.tsx.');
  }

  const educationLabel = collectNodes(
    about,
    (node) => ts.isJsxElement(node) && jsxText(node) === 'LOCATION & EDUCATION',
  ).pop();
  let educationCard = educationLabel?.parent;
  while (educationCard && descendantElements(educationCard, 'p').length < 2) {
    educationCard = educationCard.parent;
  }
  const educationParagraphs = descendantElements(educationCard, 'p')
    .map(jsxText)
    .filter(Boolean);
  const education = educationParagraphs.join(' — ');

  const cards = collectNodes(
    about,
    (node) =>
      ts.isJsxElement(node) &&
      openingOf(node)?.tagName?.text === 'span' &&
      /^\d{2}\s*\/\s/u.test(jsxText(node)),
  )
    .map((label) => {
      let card = label.parent;
      while (card && descendantElements(card, 'h3').length === 0) card = card.parent;
      const heading = descendantElements(card, 'h3').map(jsxText)[0];
      const description = descendantElements(card, 'p').map(jsxText)[0];
      return heading && description ? { heading, description } : undefined;
    })
    .filter(Boolean);

  return { paragraphs, education, cards };
}

function extractSkills(skillsSource) {
  const initializer = variableInitializer(skillsSource, 'allTechnologies');
  if (!ts.isArrayLiteralExpression(initializer)) {
    throw new Error('Expected allTechnologies to be an array literal.');
  }
  const skills = initializer.elements
    .map((element) => {
      const fields = objectFields(element);
      const name = stringValue(fields.name);
      const description = stringValue(fields.desc);
      const category = stringValue(fields.category);
      return name && description && category ? { name, description, category } : undefined;
    })
    .filter(Boolean);
  if (skills.length === 0) throw new Error('No technologies found in Skills.tsx.');
  return skills;
}

function extractProjects(projectsSource) {
  const initializer = variableInitializer(projectsSource, 'projectItems');
  if (!ts.isArrayLiteralExpression(initializer)) {
    throw new Error('Expected projectItems to be an array literal.');
  }
  const projects = initializer.elements
    .map((element) => {
      const fields = objectFields(element);
      const title = stringValue(fields.title);
      const tagline = stringValue(fields.tagline);
      const link = stringValue(fields.link);
      if (!title || !tagline || !link) return undefined;
      return {
        title,
        tagline,
        link,
        github: stringValue(fields.github) ?? '',
        category: stringValue(fields.category) ?? '',
        year: stringValue(fields.year) ?? '',
        tags: fields.tags && ts.isArrayLiteralExpression(fields.tags)
          ? fields.tags.elements.map(stringValue).filter((tag) => typeof tag === 'string')
          : [],
      };
    })
    .filter(Boolean);
  if (projects.length === 0) throw new Error('No projects found in Projects.tsx.');
  return projects;
}

function extractContact(contactSource) {
  const email = stringValue(variableInitializer(contactSource, 'email'));
  if (!email) throw new Error('Could not read the contact email from Contact.tsx.');
  const phones = objectFieldsArray(variableInitializer(contactSource, 'phones'), ['label', 'href']);
  return { email, phones };
}

function objectFieldsArray(node, requiredKeys) {
  if (!ts.isArrayLiteralExpression(node)) {
    throw new Error('Expected phones to be an array literal.');
  }
  return node.elements
    .map((element) => {
      const fields = objectFields(element);
      const values = {};
      for (const key of requiredKeys) values[key] = stringValue(fields[key]);
      return requiredKeys.every((key) => values[key]) ? values : undefined;
    })
    .filter(Boolean);
}

function extractPortfolioStack() {
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
  const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
  const seen = new Set();
  const stack = [];
  for (const [name, label] of portfolioPackages) {
    if (!dependencies[name] || seen.has(label)) continue;
    seen.add(label);
    stack.push(label);
  }
  return stack;
}

function withSources(callback) {
  const api = new API({ cwd: root });
  let snapshot;
  try {
    const absolutePaths = Object.values(sourcePaths).map((file) => path.join(root, file));
    snapshot = api.updateSnapshot({ openFiles: absolutePaths });
    const sources = {};
    for (const [key, file] of Object.entries(sourcePaths)) {
      const absolute = path.join(root, file);
      const project = snapshot.getDefaultProjectForFile(absolute);
      const sourceFile = project?.program.getSourceFile(absolute);
      if (!sourceFile) throw new Error(`Could not parse ${file}.`);
      sources[key] = sourceFile;
    }
    return callback(sources);
  } finally {
    snapshot?.dispose?.();
    api.close();
  }
}

function collectData() {
  return withSources((sources) => {
    const about = extractAboutData(sources.about);
    return {
      name: extractName(sources.navbar, sources.footer),
      role: extractRole(sources.footer, sources.hero),
      location: extractLocation(sources.footer),
      education: about.education,
      focus: extractFocus(sources.hero),
      aboutParagraphs: about.paragraphs,
      aboutCards: about.cards,
      resume: stringValue(variableInitializer(sources.hero, 'RESUME_VIEW_URL')),
      cv: stringValue(variableInitializer(sources.hero, 'CV_VIEW_URL')),
      skills: extractSkills(sources.skills),
      projects: extractProjects(sources.projects),
      contact: {
        ...extractContact(sources.contact),
        socials: collectSocialLinks([sources.hero, sources.contact]),
      },
      stack: extractPortfolioStack(),
    };
  });
}

function wrap(key, body) {
  const [start, end] = markers[key];
  return `${start}\n\n${body.trim()}\n\n${end}`;
}

function renderProfile(data) {
  const lines = [
    '## 👤 Personal Information',
    '',
    '> Auto-generated from the portfolio components. Run `npm run update-readme` after editing portfolio data.',
    '',
    `- **Name:** ${data.name}`,
  ];
  if (data.role) lines.push(`- **Role:** ${data.role}`);
  if (data.location) lines.push(`- **Location:** ${data.location}`);
  if (data.education) lines.push(`- **Education:** ${data.education}`);
  if (data.focus) lines.push(`- **Focus:** ${data.focus}`);
  lines.push(`- **Email:** ${data.contact.email}`);
  if (data.resume) lines.push(`- **Resume:** [View resume](${data.resume})`);
  if (data.cv) lines.push(`- **CV:** [Download CV](${data.cv})`);
  lines.push('', '## 🧑 About Me', '');
  lines.push(...data.aboutParagraphs.flatMap((paragraph) => [paragraph, '']));
  if (data.aboutCards.length > 0) {
    lines.push('**What I do**', '');
    for (const card of data.aboutCards) {
      lines.push(`- **${card.heading}:** ${card.description}`);
    }
    lines.push('');
  }
  return wrap('profile', lines.join('\n'));
}

function renderSkills(data) {
  const groups = new Map();
  for (const skill of data.skills) {
    if (!groups.has(skill.category)) groups.set(skill.category, []);
    groups.get(skill.category).push(skill);
  }
  const order = ['Frontend', 'Backend', 'Tools'];
  const categories = [...order.filter((name) => groups.has(name))];
  for (const name of [...groups.keys()].sort()) {
    if (!categories.includes(name)) categories.push(name);
  }

  const lines = [
    '## 🛠️ Technologies Used',
    '',
    '> Generated from `src/components/Skills.tsx`.',
    '',
  ];
  for (const category of categories) {
    lines.push(`### ${category}`, '');
    for (const skill of groups.get(category)) {
      lines.push(`- **${skill.name}** — ${skill.description}`);
    }
    lines.push('');
  }
  if (data.stack.length > 0) {
    lines.push('### This Portfolio', '', data.stack.join(' · '), '');
  }
  return wrap('skills', lines.join('\n'));
}

function renderProjects(data) {
  const lines = [
    '## 🚀 Featured Projects',
    '',
    '> Generated from `src/components/Projects.tsx`.',
    '',
  ];
  data.projects.forEach((project, index) => {
    lines.push(`### ${index + 1}. ${project.title}`, '', project.tagline, '');
    const meta = [];
    if (project.category) meta.push(`**Category:** ${project.category}`);
    if (project.year) meta.push(`**Year:** ${project.year}`);
    if (meta.length > 0) lines.push(meta.join(' · '), '');
    if (project.tags.length > 0) {
      lines.push(`**Technologies:** ${project.tags.join(', ')}`, '');
    }
    lines.push(`- **Live Demo:** [View project](${project.link})`);
    if (project.github) lines.push(`- **Source Code:** [View repository](${project.github})`);
    lines.push('');
  });
  return wrap('projects', lines.join('\n'));
}

function renderContact(data) {
  const lines = [
    '## 📬 Contact Me',
    '',
    `**${data.name}**`,
    '',
    `- **Email:** ${data.contact.email}`,
  ];
  for (const phone of data.contact.phones) {
    lines.push(`- **Phone:** [${phone.label}](${phone.href})`);
  }
  for (const social of data.contact.socials) {
    lines.push(`- **${social.label}:** [${social.label}](${social.href})`);
  }
  return wrap('contact', lines.join('\n'));
}

function headingStart(text, heading) {
  if (text.startsWith(heading)) return 0;
  const index = text.indexOf(`\n${heading}`);
  return index === -1 ? -1 : index + 1;
}

function splice(text, start, end, block) {
  const before = text.slice(0, start).replace(/\s+$/u, '');
  const after = text.slice(end).replace(/^\s+/u, '');
  return `${before}\n\n${block.trim()}\n\n${after}`;
}

function replaceManaged(text, key, block, fallback) {
  const [startMarker, endMarker] = markers[key];
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start === -1 && end === -1) return fallback(text, block);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Malformed README markers for "${key}".`);
  }
  return splice(text, start, end + endMarker.length, block);
}

function replaceSection(heading) {
  return (text, block) => {
    const start = headingStart(text, heading);
    if (start === -1) throw new Error(`Could not find the "${heading}" section in README.md.`);
    const next = text.indexOf('\n## ', start + heading.length);
    const end = next === -1 ? text.length : next + 1;
    return splice(text, start, end, block);
  };
}

function insertBefore(anchor) {
  return (text, block) => {
    const start = text.indexOf(anchor);
    if (start === -1) throw new Error(`Could not find the "${anchor}" anchor in README.md.`);
    return splice(text, start, start, block);
  };
}

function updateReadme(data) {
  const raw = readFileSync(readmePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  let readme = raw.replace(/\r\n/gu, '\n');

  readme = replaceManaged(
    readme,
    'profile',
    renderProfile(data),
    insertBefore('## 🌐 About The Project'),
  );
  readme = replaceManaged(
    readme,
    'skills',
    renderSkills(data),
    replaceSection('## 🛠️ Technologies Used'),
  );
  readme = replaceManaged(
    readme,
    'projects',
    renderProjects(data),
    insertBefore('## 📂 Project Structure'),
  );
  readme = replaceManaged(
    readme,
    'contact',
    renderContact(data),
    replaceSection('## 📬 Contact Me'),
  );

  const output = `${readme.trimEnd()}\n`;
  const next = eol === '\n' ? output : output.replace(/\n/gu, eol);
  if (next !== raw) {
    writeFileSync(readmePath, next, 'utf8');
    console.log('README.md updated from portfolio data.');
  } else {
    console.log('README.md is already up to date.');
  }
}

try {
  updateReadme(collectData());
} catch (error) {
  console.error(`[update-readme] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
