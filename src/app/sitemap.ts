import type { MetadataRoute } from 'next'
import { SITE } from '@/lib/site'

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date()
  return ['', '/board', '/submit', '/seats', '/docs'].map((p) => ({ url: `${SITE.url}${p}`, lastModified: now, changeFrequency: p === '/board' || p === '' ? 'hourly' : 'weekly', priority: p === '' ? 1 : 0.7 }))
}
