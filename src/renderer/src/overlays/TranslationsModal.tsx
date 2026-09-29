/**
 * Bible translations: the official download catalogue, third-party catalogues
 * and the "get more" guidance. Everything here talks to the real bible service —
 * installs download, uninstalls delete, and Import files opens a file picker
 * that reads USFM, OSIS, JSON, CSV and plain-text Bibles (bible/import.ts).
 *
 * Removing follows the rule the service enforces, the same one Settings shows:
 * anything but the last installed translation.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { BibleTranslation } from '@shared/types'
import { useStore } from '@/store'
import {
  Badge,
  Button,
  ConfirmDialog,
  Input,
  Modal,
  Select,
  Spinner,
  Tabs,
  useMenu,
  useToast
} from '@/components/ui'
import { bytes } from '@/lib/format'
import s from './overlays.module.css'

type Tab = 'official' | 'third' | 'more'

const SOURCES_URL = 'https://autosermon.app/bibles'
const CATALOGS_URL = 'https://autosermon.app/bibles/catalogs'

/** Friendly names for the language codes the catalogue uses. */
const LANGUAGES: Record<string, string> = {
  eng: 'English',
  en: 'English',
  spa: 'Español',
  es: 'Español',
  fra: 'Français',
  fr: 'Français',
  deu: 'Deutsch',
  de: 'Deutsch',
  por: 'Português',
  pt: 'Português',
  swa: 'Kiswahili',
  yor: 'Yorùbá',
  hau: 'Hausa',
  ibo: 'Igbo',
  grc: 'Greek (Koine)',
  heb: 'Hebrew',
  lat: 'Latin'
}

const languageName = (code: string): string => LANGUAGES[code.toLowerCase()] ?? code

interface RowProps {
  t: BibleTranslation
  busy: boolean
  starred: boolean
  isDefault: boolean
  onInstall: () => void
  onMenu: (e: React.MouseEvent) => void
}

const TranslationRow: React.FC<RowProps> = ({ t, busy, starred, isDefault, onInstall, onMenu }) => (
  <div className={s.transRow}>
    <span className={s.transMain}>
      <span className={s.transName}>
        {t.name}
        {starred && (
          <span title="Starred" style={{ color: 'var(--warning)', marginLeft: 6 }}>
            ★
          </span>
        )}
      </span>
      <span className={s.transMeta}>
        {t.id} · {t.language.toLowerCase()}
        {t.installed && t.size ? ` · ${bytes(t.size)}` : ''}
      </span>
    </span>
    {isDefault && <Badge>Default</Badge>}
    {t.installed ? (
      <Button size="sm" onClick={onMenu} title={`Manage ${t.name}`}>
        Installed ▾
      </Button>
    ) : busy ? (
      <Button size="sm" disabled>
        <Spinner />
        Installing…
      </Button>
    ) : (
      <Button size="sm" variant="primary" onClick={onInstall}>
        Install
      </Button>
    )}
  </div>
)

export const TranslationsModal: React.FC = () => {
  const open = useStore((st) => st.translationsModal)
  // Raised above whichever modal opened it, so it never lands underneath.
  const stacked = useStore((st) => st.onboardingOpen || st.compareOpen !== null)
  const setOverlay = useStore((st) => st.setOverlay)
  const setTranslation = useStore((st) => st.setTranslation)
  const patchSettings = useStore((st) => st.patchSettings)
  const starred = useStore((st) => st.settings?.bible.starred) ?? []
  const defaultTranslation = useStore((st) => st.settings?.bible.defaultTranslation) ?? ''

  const [tab, setTab] = useState<Tab>('official')
  const [catalog, setCatalog] = useState<BibleTranslation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState<string[]>([])
  const [language, setLanguage] = useState('all')
  const [query, setQuery] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [thirdParty, setThirdParty] = useState<BibleTranslation[] | null>(null)
  const [thirdBusy, setThirdBusy] = useState(false)
  const [thirdError, setThirdError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<BibleTranslation | null>(null)
  const [reload, setReload] = useState(0)

  const { menu, openUnder } = useMenu()
  const { push } = useToast()

  const close = useCallback(() => setOverlay({ translationsModal: false }), [setOverlay])

  /** The last installed translation cannot be removed. */
  const installedCount = useMemo(() => catalog.filter((t) => t.installed).length, [catalog])

  /* The catalogue is a screen-local read; the store does not carry it. */
  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const [cat, installed] = await Promise.all([
          window.autosermon['bible:catalog'](),
          window.autosermon['bible:translations']()
        ])
        if (!alive) return
        const byId = new Map(installed.map((t) => [t.id, t]))
        const merged = cat.map((t) => byId.get(t.id) ?? t)
        for (const t of installed) if (!merged.some((m) => m.id === t.id)) merged.push(t)
        setCatalog(merged)
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, reload])

  useEffect(() => {
    if (open) return
    setTab('official')
    setQuery('')
    setThirdParty(null)
    setThirdError(null)
  }, [open])

  const install = useCallback(
    async (t: BibleTranslation) => {
      setInstalling((x) => [...x, t.id])
      try {
        const done = await window.autosermon['bible:install'](t.id)
        setCatalog((list) => list.map((x) => (x.id === done.id ? done : x)))
        setThirdParty((list) => list?.map((x) => (x.id === done.id ? done : x)) ?? null)
        push('success', `${done.name} installed.`)
      } catch (err) {
        push('error', `Could not install ${t.name}. ${err instanceof Error ? err.message : ''}`.trim())
      } finally {
        setInstalling((x) => x.filter((id) => id !== t.id))
      }
    },
    [push]
  )

  const uninstall = useCallback(
    async (t: BibleTranslation) => {
      try {
        await window.autosermon['bible:uninstall'](t.id)
        // The service refuses the last translation and says why itself, so
        // only a translation that is really gone is shown as removed.
        const still = (await window.autosermon['bible:translations']()).some((x) => x.id === t.id)
        if (still) return
        setCatalog((list) => list.map((x) => (x.id === t.id ? { ...x, installed: false } : x)))
        setThirdParty((list) => list?.map((x) => (x.id === t.id ? { ...x, installed: false } : x)) ?? null)
        push('info', `${t.name} removed.`)
      } catch (err) {
        push('error', `Could not remove ${t.name}. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  const toggleStar = useCallback(
    (id: string) => {
      const next = starred.includes(id) ? starred.filter((x) => x !== id) : [...starred, id]
      void patchSettings({ bible: { starred: next } })
    },
    [starred, patchSettings]
  )

  const rowMenu = useCallback(
    (e: React.MouseEvent, t: BibleTranslation) => {
      openUnder(e, [
        {
          label: 'Use as default translation',
          checked: defaultTranslation === t.id,
          disabled: defaultTranslation === t.id,
          onSelect: () => void setTranslation(t.id)
        },
        {
          label: starred.includes(t.id) ? 'Remove star' : 'Star this translation',
          onSelect: () => toggleStar(t.id)
        },
        { sep: true },
        {
          label: 'Remove',
          danger: true,
          disabled: installedCount <= 1,
          onSelect: () => setConfirmRemove(t)
        }
      ])
    },
    [openUnder, defaultTranslation, setTranslation, starred, toggleStar, installedCount]
  )

  const addSource = useCallback(async () => {
    const url = sourceUrl.trim()
    if (!url) return
    setThirdBusy(true)
    setThirdError(null)
    try {
      const found = await window.autosermon['bible:catalog'](url)
      setThirdParty(found)
      if (!found.length) push('warn', 'That catalog listed no translations.')
    } catch (err) {
      setThirdParty(null)
      setThirdError(err instanceof Error ? err.message : String(err))
    } finally {
      setThirdBusy(false)
    }
  }, [sourceUrl, push])

  const importFile = useCallback(async () => {
    try {
      const added = await window.autosermon['bible:importFile']()
      if (added.length) {
        setCatalog((list) => {
          const next = list.slice()
          for (const t of added) {
            const at = next.findIndex((x) => x.id === t.id)
            if (at >= 0) next[at] = t
            else next.push(t)
          }
          return next
        })
        push('success', `Imported ${added.length} translation${added.length === 1 ? '' : 's'}.`)
        setTab('official')
      }
    } catch (err) {
      push('error', `Import failed. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [push])

  const languages = useMemo(() => {
    const set = new Map<string, string>()
    for (const t of catalog) set.set(t.language.toLowerCase(), languageName(t.language))
    return [...set.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [catalog])

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matches = catalog.filter((t) => {
      if (language !== 'all' && t.language.toLowerCase() !== language) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        languageName(t.language).toLowerCase().includes(q)
      )
    })
    const map = new Map<string, BibleTranslation[]>()
    for (const t of matches) {
      const key = languageName(t.language)
      const list = map.get(key)
      if (list) list.push(t)
      else map.set(key, [t])
    }
    return [...map.entries()]
      .sort((a, b) => (a[0] === 'English' ? -1 : b[0] === 'English' ? 1 : a[0].localeCompare(b[0])))
      .map(([name, list]) => [name, list.sort((a, b) => a.name.localeCompare(b.name))] as const)
  }, [catalog, language, query])

  const renderRow = (t: BibleTranslation): React.ReactNode => (
    <TranslationRow
      key={`${t.source}-${t.id}`}
      t={t}
      busy={installing.includes(t.id)}
      starred={starred.includes(t.id)}
      isDefault={defaultTranslation === t.id}
      onInstall={() => void install(t)}
      onMenu={(e) => rowMenu(e, t)}
    />
  )

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        width={720}
        align="top"
        zIndex={stacked ? 86 : undefined}
        title="Bible translations"
        beforeBody={
          <div style={{ padding: '12px 20px 0', borderBottom: '1px solid var(--border)' }}>
            <Tabs
              value={tab}
              onChange={setTab}
              options={[
                { value: 'official', label: 'Official translations' },
                { value: 'third', label: 'Third party' },
                { value: 'more', label: 'Get more translations' }
              ]}
            />
          </div>
        }
      >
        <div className={s.stack}>
          {tab === 'official' && (
            <>
              <div className={s.filterGrid}>
                <Select
                  size="md"
                  aria-label="Filter by language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="all">All languages</option>
                  {languages.map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </Select>
                <Input
                  size="md"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search translations"
                  aria-label="Search translations"
                />
              </div>

              {loading && (
                <div className={s.busyRow}>
                  <Spinner />
                  Loading catalog…
                </div>
              )}

              {!loading && error && (
                <div className={s.errorBox}>
                  <span style={{ flex: 1 }}>Could not load the catalog. {error}</span>
                  <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                    Retry
                  </Button>
                </div>
              )}

              {!loading && !error && grouped.length === 0 && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                  No translations match {query.trim() ? `“${query.trim()}”` : 'that filter'}
                </div>
              )}

              {!loading &&
                grouped.map(([name, list]) => (
                  <React.Fragment key={name}>
                    <div className={s.sectionLabel}>{name}</div>
                    {list.map(renderRow)}
                  </React.Fragment>
                ))}
            </>
          )}

          {tab === 'third' && (
            <>
              <div className={s.rowBetween}>
                <span style={{ fontWeight: 500 }}>Catalog source URL</span>
                <Button size="sm" onClick={() => void window.autosermon['app:openExternal'](CATALOGS_URL)}>
                  Find third-party catalogs ↗
                </Button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Input
                  size="lg"
                  mono
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void addSource()
                  }}
                  placeholder="https://example.com/bibles.xml"
                  aria-label="Catalog source URL"
                  style={{ flex: 1 }}
                />
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!sourceUrl.trim() || thirdBusy}
                  onClick={() => void addSource()}
                >
                  {thirdBusy ? <Spinner /> : null}
                  Add source
                </Button>
              </div>
              <p className={s.copySm}>Check the source’s licensing before using its Bible files</p>

              {thirdError && (
                <div className={s.errorBox}>
                  <span style={{ flex: 1 }}>Could not read that catalog. {thirdError}</span>
                  <Button size="xs" onClick={() => void addSource()}>
                    Retry
                  </Button>
                </div>
              )}

              {!thirdError && !thirdParty && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>Add a catalog URL to browse its translations</div>
              )}

              {thirdParty && thirdParty.length === 0 && !thirdError && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>This catalog lists no translations</div>
              )}

              {thirdParty?.map(renderRow)}
            </>
          )}

          {tab === 'more' && (
            <>
              <p className={s.copy}>Import USFM, OSIS, JSON, CSV or text files, or find openly licensed sources</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="primary" onClick={() => void window.autosermon['app:openExternal'](SOURCES_URL)}>
                  Find Bible sources ↗
                </Button>
                <Button onClick={() => void importFile()}>Import files</Button>
              </div>
              <div className={s.noteBox}>Only use Bible files you have the right to use</div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmRemove !== null}
        title="Remove this translation?"
        danger
        confirmLabel="Remove"
        message={
          confirmRemove
            ? `${confirmRemove.name} (${confirmRemove.id}) will be deleted from this computer.`
            : ''
        }
        onConfirm={() => {
          if (confirmRemove) void uninstall(confirmRemove)
        }}
        onClose={() => setConfirmRemove(null)}
      />

      {menu}
    </>
  )
}
