import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { translateToArabic } from './arabic.js';

const LocaleContext = createContext(null);

const originalTextByNode = new WeakMap();
const originalAttributesByElement = new WeakMap();

export function LocaleProvider({ children }) {
  const [locale, setLocaleState] = useState(() => globalThis.localStorage?.getItem('optipower-language') === 'ar' ? 'ar' : 'en');
  const setLocale = (next) => {
    const value = next === 'ar' ? 'ar' : 'en';
    globalThis.localStorage?.setItem('optipower-language', value);
    setLocaleState(value);
  };
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  }, [locale]);
  useEffect(() => {
    const translateText = (node) => {
      const previous = originalTextByNode.get(node);
      const source = previous && node.nodeValue === previous.translated ? previous.source : node.nodeValue;
      const translated = locale === 'ar' ? translateToArabic(source) : source;
      originalTextByNode.set(node, { source, translated });
      if (node.nodeValue !== translated) node.nodeValue = translated;
    };
    const translateElement = (element) => {
      const attributes = originalAttributesByElement.get(element) ?? new Map();
      for (const name of ['aria-label', 'title', 'placeholder']) {
        const current = element.getAttribute(name);
        if (current == null) continue;
        const previous = attributes.get(name);
        const source = previous && current === previous.translated ? previous.source : current;
        const translated = locale === 'ar' ? translateToArabic(source) : source;
        attributes.set(name, { source, translated });
        if (current !== translated) element.setAttribute(name, translated);
      }
      originalAttributesByElement.set(element, attributes);
    };
    const visit = (root) => {
      if (root.nodeType === globalThis.Node.TEXT_NODE) {
        if (!root.parentElement?.closest('script,style,textarea,pre,code,[data-no-translate]')) translateText(root);
        return;
      }
      if (root.nodeType === globalThis.Node.ELEMENT_NODE) translateElement(root);
      const walker = document.createTreeWalker(root, globalThis.NodeFilter.SHOW_ELEMENT | globalThis.NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.nodeType === globalThis.Node.TEXT_NODE) {
          if (!node.parentElement?.closest('script,style,textarea,pre,code,[data-no-translate]')) translateText(node);
        } else translateElement(node);
      }
    };
    const root = document.getElementById('root') ?? document.body;
    visit(root);
    const observer = new globalThis.MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'characterData') translateText(change.target);
        else if (change.type === 'attributes') translateElement(change.target);
        else change.addedNodes.forEach(visit);
      }
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'title', 'placeholder'] });
    return () => observer.disconnect();
  }, [locale]);
  const value = useMemo(() => ({ locale, setLocale, t: (text) => locale === 'ar' && typeof text === 'string' ? translateToArabic(text) : text }), [locale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used inside LocaleProvider');
  return value;
}
