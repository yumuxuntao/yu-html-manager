const HTTP_URL_RE = /https?:\/\/[^\s<>"'\u3000-\u303f\uff00-\uffef]+/i;
const TRAILING_PUNCT_RE = /[.,;)\]}>"'`|~]+$/;
const RAW_HTML_OR_FENCE_RE =
  /(?:<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>]|<svg\b|<div\b|<section\b|<article\b|<main\b|<header\b|<footer\b|<table\b|<form\b|<ul\b|<ol\b|<p[\s>]|<h[1-6][\s>]|<a\s+href\s*=|<img\b|<script\b|<style\b|<canvas\b|```(?:html|htm|xhtml|svg)?\s*\r?\n|&lt;!doctype\s+html\b|&lt;html\b|^data:text\/html)/i;

/**
 * Extracts a shareable http(s) URL from pasted or shared text, while never misclassifying
 * raw HTML documents or Markdown HTML code blocks that merely contain CDN links.
 */
export function extractShareUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Never treat actual HTML markup / Markdown HTML code blocks as a URL share.
  if (RAW_HTML_OR_FENCE_RE.test(trimmed.slice(0, 8192))) {
    return null;
  }

  const match = HTTP_URL_RE.exec(trimmed);
  if (!match) return null;
  const candidate = match[0].replace(TRAILING_PUNCT_RE, '');

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function inferSourceAppIdFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (
      host === 'gemini.google.com' ||
      host.endsWith('.gemini.google.com') ||
      host === 'bard.google.com' ||
      (host === 'g.co' && path.startsWith('/gemini'))
    ) {
      return 'gemini';
    }
    if (
      host === 'chatgpt.com' ||
      host === 'chat.openai.com' ||
      host.endsWith('.chatgpt.com') ||
      host === 'oaiusercontent.com' ||
      host.endsWith('.oaiusercontent.com')
    ) {
      return 'chatgpt';
    }
    if (
      host === 'claude.ai' ||
      host.endsWith('.claude.ai') ||
      host === 'claude.site' ||
      host.endsWith('.claude.site') ||
      host === 'claudeusercontent.com' ||
      host.endsWith('.claudeusercontent.com')
    ) {
      return 'claude';
    }
    if (host === 'deepseek.com' || host === 'chat.deepseek.com' || host.endsWith('.deepseek.com')) {
      return 'deepseek';
    }
    if (
      host === 'kimi.moonshot.cn' ||
      host === 'moonshot.cn' ||
      host.endsWith('.moonshot.cn') ||
      host === 'kimi.com' ||
      host.endsWith('.kimi.com') ||
      host === 'kimi.ai' ||
      host.endsWith('.kimi.ai')
    ) {
      return 'kimi';
    }
    if (host === 'doubao.com' || host.endsWith('.doubao.com')) {
      return 'doubao';
    }
    if (
      host === 'tongyi.aliyun.com' ||
      host === 'tongyi.com' ||
      host.endsWith('.tongyi.com') ||
      host === 'qianwen.com' ||
      host.endsWith('.qianwen.com') ||
      host === 'qianwen.aliyun.com' ||
      host === 'chat.qwen.ai' ||
      host === 'chat.qwenlm.ai' ||
      host === 'qwen.ai' ||
      host.endsWith('.qwen.ai')
    ) {
      return 'tongyi';
    }
    if (
      host === 'yuanbao.tencent.com' ||
      host.endsWith('.yuanbao.tencent.com') ||
      host === 'yb.tencent.com' ||
      host.endsWith('.yb.tencent.com') ||
      host === 'yuanbao.qq.com' ||
      host.endsWith('.yuanbao.qq.com') ||
      host === 'hunyuan.tencent.com' ||
      host.endsWith('.hunyuan.tencent.com')
    ) {
      return 'yuanbao';
    }
    if (host === 'yiyan.baidu.com' || host === 'wenxiaoyan.baidu.com') {
      return 'wenxin';
    }
    if (host === 'poe.com' || host.endsWith('.poe.com')) {
      return 'poe';
    }
    if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) {
      return 'perplexity';
    }
    return 'browser';
  } catch {
    return 'browser';
  }
}

export function getUrlHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
