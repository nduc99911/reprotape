const KEY_STYLE_PROPS = [
  'display',
  'position',
  'width',
  'height',
  'zIndex',
  'overflow',
  'opacity',
  'pointerEvents',
  'visibility'
] as const;

export function buildUniqueSelector(el: Element): string {
  if (el.id) {
    return `${el.tagName.toLowerCase()}#${CSS?.escape ? CSS.escape(el.id) : el.id}`;
  }
  const testId = el.getAttribute('data-testid') ?? el.getAttribute('data-test');
  if (testId) {
    return `${el.tagName.toLowerCase()}[data-testid="${testId.replace(/"/g, '\\"')}"]`;
  }

  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current.nodeType === 1 && depth < 4) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    if (current.id) {
      parts.unshift(`${tag}#${current.id}`);
      break;
    }

    const classes = Array.from(current.classList)
      .filter((c) => c.length > 0 && c.length < 32 && !/[:[\]/]/.test(c))
      .slice(0, 2);

    let segment = classes.length > 0 ? `${tag}.${classes.join('.')}` : tag;
    const parent: Element | null = current.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((s) => s.tagName === current!.tagName);
      if (siblings.length > 1) {
        const idx = siblings.indexOf(current) + 1;
        segment += `:nth-of-type(${idx})`;
      }
    }
    parts.unshift(segment);
    current = parent;
    depth += 1;
  }

  return parts.join(' > ') || el.tagName.toLowerCase();
}

export function extractComputedSummary(el: Element): Record<string, string> {
  if (typeof window === 'undefined' || !window.getComputedStyle) return {};
  const computed = window.getComputedStyle(el);
  const out: Record<string, string> = {};
  for (const prop of KEY_STYLE_PROPS) {
    const val = computed[prop];
    if (val && val !== 'auto' && val !== 'normal' && val !== 'none' && val !== 'visible') {
      out[prop] = val;
    }
  }
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) {
    out.width = `${Math.round(rect.width)}px`;
    out.height = `${Math.round(rect.height)}px`;
  }
  return out;
}

export function extractComponentPath(el: Element): string[] {
  const names: string[] = [];
  const rec = el as unknown as Record<string, unknown>;

  try {
    const fiberKey = Object.keys(rec).find((k) => k.startsWith('__reactFiber$'));
    if (fiberKey) {
      let fiber = rec[fiberKey] as Record<string, unknown> | null;
      let hops = 0;
      while (fiber && names.length < 5 && hops < 40) {
        const type = fiber.type as Record<string, unknown> | ((...a: unknown[]) => unknown) | string | undefined;
        if (typeof type === 'function') {
          const fn = type as { displayName?: string; name?: string };
          const label = fn.displayName || fn.name;
          if (label && label.length > 1 && !names.includes(label)) {
            names.unshift(label);
          }
        } else if (typeof type === 'object' && type !== null) {
          const obj = type as { displayName?: string; render?: { displayName?: string; name?: string } };
          const label = obj.displayName || obj.render?.displayName || obj.render?.name;
          if (label && label.length > 1 && !names.includes(label)) {
            names.unshift(label);
          }
        }
        fiber = (fiber.return as Record<string, unknown> | null) ?? null;
        hops += 1;
      }
      if (names.length > 0) return names;
    }

    let vueInst = rec.__vueParentComponent as Record<string, unknown> | null | undefined;
    let vueHops = 0;
    while (vueInst && names.length < 5 && vueHops < 30) {
      const type = vueInst.type as { name?: string; __name?: string } | undefined;
      const label = type?.name || type?.__name;
      if (label && !names.includes(label)) names.unshift(label);
      vueInst = (vueInst.parent as Record<string, unknown> | null) ?? null;
      vueHops += 1;
    }
    if (names.length > 0) return names;

    const svelteMeta = rec.__svelte_meta as { loc?: { file?: string } } | undefined;
    if (svelteMeta?.loc?.file) {
      names.push(svelteMeta.loc.file.split(/[\\/]/).pop() ?? svelteMeta.loc.file);
    }
  } catch {
    return [];
  }

  return names;
}

export function isSensitiveElement(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') return true;
  if (el.closest('[data-reprotape-mask]')) return true;
  return false;
}

/**
 * Clones an element subtree and replaces all password inputs and [data-reprotape-mask]
 * descendants BEFORE reading outerHTML, preventing parent-container secret leakage!
 */
export function sanitizeElementOuterHtml(el: Element): string {
  if (isSensitiveElement(el)) {
    return `<${el.tagName.toLowerCase()} data-reprotape-masked="true">[MASKED]</${el.tagName.toLowerCase()}>`;
  }
  const clone = el.cloneNode(true) as Element;
  const sensitiveNodes = clone.querySelectorAll('input[type="password"], [data-reprotape-mask]');
  for (const node of Array.from(sensitiveNodes)) {
    if (node instanceof HTMLInputElement && node.type.toLowerCase() === 'password') {
      node.removeAttribute('value');
      node.setAttribute('value', '[REDACTED:PASSWORD]');
    } else {
      node.textContent = '[MASKED]';
      node.removeAttribute('value');
    }
  }
  return clone.outerHTML;
}

/**
 * Extracts visible text label while stripping any text inside descendant [data-reprotape-mask] or password elements.
 */
export function extractSafeLabel(el: Element, maxLen = 48): string | undefined {
  if (isSensitiveElement(el)) return '[MASKED]';
  const clone = el.cloneNode(true) as Element;
  for (const node of Array.from(clone.querySelectorAll('input[type="password"], [data-reprotape-mask]'))) {
    node.textContent = '[MASKED]';
  }
  const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return text || undefined;
}
