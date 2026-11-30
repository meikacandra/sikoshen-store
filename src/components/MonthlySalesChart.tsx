import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { numberFmt, type MonthlySalesPoint } from '../lib/planner'

/** Warna tetap per produk (tidak berubah saat filter), sudah lolos uji palet buta warna. */
const PRODUCT_COLORS: Record<string, string> = {
  'Tony Jack Biasa': '#1D4ED8',
  'Kemeja Denim': '#0F9F8F',
  'Iron Head Ultimate': '#D97706',
}
const FALLBACK_COLORS = ['#7C3AED', '#DB2777', '#4D7C0F']
const PRODUCT_ORDER = ['Tony Jack Biasa', 'Kemeja Denim', 'Iron Head Ultimate']
const COLOR_MASUK = '#0891B2'
const COLOR_KELUAR = '#7C3AED'

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const MONTHS_LONG_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

type Mode = 'garis' | 'batang'

function ymShort(ym: string) {
  const [y, m] = ym.split('-')
  return `${MONTHS_ID[Number(m) - 1]} ${y.slice(2)}`
}

function ymLong(ym: string) {
  const [y, m] = ym.split('-')
  return `${MONTHS_LONG_ID[Number(m) - 1]} ${y}`
}

/** Penjualan (barang keluar) satu produk pada satu bulan; mendukung data lama tanpa `totals`. */
function keluarOf(d: MonthlySalesPoint, product: string): number {
  if (d.totals && product in d.totals) return d.totals[product]
  if (product === 'Tony Jack Biasa') return d.tjb
  if (product === 'Kemeja Denim') return d.denim
  if (product === 'Iron Head Ultimate') return d.ihu
  return 0
}

function masukOf(d: MonthlySalesPoint, product: string): number {
  return d.masuk?.[product] ?? 0
}

function niceStep(max: number) {
  const target = max / 4
  const steps = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000]
  return steps.find((s) => s >= target) ?? Math.ceil(target / 10000) * 10000
}

/** Batang dengan sudut atas membulat 4px, menempel di garis dasar. */
function barPath(x: number, y: number, w: number, h: number) {
  if (h <= 0) return ''
  const r = Math.min(4, w / 2, h)
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`
}

export function MonthlySalesChart({ series }: { series: MonthlySalesPoint[] }) {
  const products = useMemo(() => {
    const names = new Set<string>()
    series.forEach((d) => {
      if (d.totals) Object.keys(d.totals).forEach((k) => names.add(k))
      else PRODUCT_ORDER.forEach((k) => names.add(k))
    })
    return [...names].sort((a, b) => {
      const ia = PRODUCT_ORDER.indexOf(a)
      const ib = PRODUCT_ORDER.indexOf(b)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b)
    })
  }, [series])
  const colorOf = (p: string) =>
    PRODUCT_COLORS[p] ?? FALLBACK_COLORS[Math.max(0, products.indexOf(p) - PRODUCT_ORDER.length) % FALLBACK_COLORS.length]

  const years = useMemo(() => [...new Set(series.map((d) => d.ym.slice(0, 4)))], [series])
  const hasMasuk = series.some((d) => d.masuk !== undefined)

  const [mode, setMode] = useState<Mode>('garis')
  const [selected, setSelected] = useState<string[]>(products)
  const [range, setRange] = useState<string>('semua')
  const [hover, setHover] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null)

  const active = products.filter((p) => selected.includes(p))

  const view = useMemo(() => {
    if (range === '12') return series.slice(-12)
    if (range === '24') return series.slice(-24)
    if (range.startsWith('th-')) return series.filter((d) => d.ym.startsWith(range.slice(3)))
    return series
  }, [series, range])

  const toggleProduct = (p: string) => {
    setSelected((cur) => (cur.includes(p) ? (cur.length > 1 ? cur.filter((x) => x !== p) : cur) : [...cur, p]))
  }

  // ---------- geometri ----------
  const width = 920
  const height = 300
  const padL = 52
  const padR = 16
  const padT = 16
  const padB = 34
  const plotW = width - padL - padR
  const plotH = height - padT - padB
  const n = view.length
  const slot = n > 0 ? plotW / n : plotW
  const xAt = (i: number) => padL + slot * (i + 0.5)

  const sumKeluar = (d: MonthlySalesPoint) => active.reduce((s, p) => s + keluarOf(d, p), 0)
  const sumMasuk = (d: MonthlySalesPoint) => active.reduce((s, p) => s + masukOf(d, p), 0)

  const rawMax = Math.max(
    10,
    ...view.flatMap((d) =>
      mode === 'garis' ? active.map((p) => keluarOf(d, p)) : [sumKeluar(d), hasMasuk ? sumMasuk(d) : 0],
    ),
  )
  const step = niceStep(rawMax)
  const maxY = Math.ceil(rawMax / step) * step
  const yAt = (v: number) => padT + plotH - (Math.min(maxY, Math.max(0, v)) / maxY) * plotH
  const yTicks: number[] = []
  for (let v = 0; v <= maxY; v += step) yTicks.push(v)

  const tickEvery = Math.max(1, Math.ceil(n / 9))
  const ramadanIdx = view.map((d, i) => (d.ramadan ? i : -1)).filter((i) => i >= 0)

  const indexFromPointer = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current
    if (!svg || n === 0) return null
    const rect = svg.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * width
    const i = Math.floor((x - padL) / slot)
    return Math.min(n - 1, Math.max(0, i))
  }

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (n === 0) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setHover((h) => Math.min(n - 1, (h ?? -1) + 1))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setHover((h) => Math.max(0, (h ?? n) - 1))
    } else if (e.key === 'Escape') {
      setHover(null)
    }
  }

  // ---------- ringkasan periode ----------
  const totalKeluar = view.reduce((s, d) => s + sumKeluar(d), 0)
  const totalMasuk = view.reduce((s, d) => s + sumMasuk(d), 0)
  const peak = view.reduce<{ ym: string; v: number } | null>((best, d) => {
    const v = sumKeluar(d)
    return !best || v > best.v ? { ym: d.ym, v } : best
  }, null)
  const ramadanAvg = (() => {
    const r = view.filter((d) => d.ramadan)
    const b = view.filter((d) => !d.ramadan)
    if (!r.length || !b.length) return null
    const avg = (arr: MonthlySalesPoint[]) => arr.reduce((s, d) => s + sumKeluar(d), 0) / arr.length
    const avgB = avg(b)
    return avgB > 0 ? avg(r) / avgB : null
  })()

  const hovered = hover !== null && hover < n ? view[hover] : null
  const tipLeftPct = hover !== null ? (xAt(hover) / width) * 100 : 0
  const tipOnLeft = tipLeftPct > 58

  const chipStyle = (on: boolean) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 12px',
    borderRadius: '999px',
    border: `1px solid ${on ? '#1D4ED8' : '#D5DADF'}`,
    background: on ? '#EFF4FF' : '#FFFFFF',
    color: on ? '#17212B' : '#5B6670',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  })
  const segStyle = (on: boolean) => ({
    padding: '6px 14px',
    border: 'none',
    borderRadius: '8px',
    background: on ? '#FFFFFF' : 'transparent',
    boxShadow: on ? '0 1px 2px rgba(0,0,0,0.12)' : 'none',
    color: on ? '#17212B' : '#5B6670',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Baris filter */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#5B6670' }}>
          Periode
          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value)
              setHover(null)
            }}
            style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #D5DADF', fontSize: '13px', color: '#17212B', background: '#FFF' }}
          >
            <option value="semua">Semua data</option>
            <option value="24">24 bulan terakhir</option>
            <option value="12">12 bulan terakhir</option>
            {years.map((y) => (
              <option key={y} value={`th-${y}`}>
                Tahun {y}
              </option>
            ))}
          </select>
        </label>

        <div role="group" aria-label="Jenis grafik" style={{ display: 'inline-flex', padding: '3px', borderRadius: '10px', background: '#EEF0F2' }}>
          <button type="button" aria-pressed={mode === 'garis'} style={segStyle(mode === 'garis')} onClick={() => setMode('garis')}>
            Garis · penjualan
          </button>
          <button type="button" aria-pressed={mode === 'batang'} style={segStyle(mode === 'batang')} onClick={() => setMode('batang')}>
            Batang · masuk vs keluar
          </button>
        </div>

        <div role="group" aria-label="Filter produk" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {products.map((p) => {
            const on = selected.includes(p)
            return (
              <button key={p} type="button" aria-pressed={on} style={chipStyle(on)} onClick={() => toggleProduct(p)}
                title={on && selected.length === 1 ? 'Minimal satu produk harus dipilih' : undefined}>
                <svg width="16" height="10" aria-hidden="true">
                  {mode === 'garis' ? (
                    <line x1="1" y1="5" x2="15" y2="5" stroke={on ? colorOf(p) : '#B8C0C7'} strokeWidth="2.5" strokeLinecap="round" />
                  ) : (
                    <rect x="3" y="1" width="10" height="8" rx="2" fill={on ? '#17212B' : '#B8C0C7'} />
                  )}
                </svg>
                {p}
              </button>
            )
          })}
        </div>
      </div>

      {/* Legenda */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '12.5px', color: '#3F4A54', alignItems: 'center' }}>
        {mode === 'garis' ? (
          active.map((p) => (
            <span key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke={colorOf(p)} strokeWidth="2.5" strokeLinecap="round" /></svg>
              {p} (barang keluar)
            </span>
          ))
        ) : (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill={COLOR_MASUK} /></svg>
              Barang masuk
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill={COLOR_KELUAR} /></svg>
              Barang keluar (penjualan)
            </span>
            <span style={{ color: '#5B6670' }}>· jumlah dari produk yang dipilih</span>
          </>
        )}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#5B6670' }}>
          <svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill="#FDBA74" fillOpacity="0.45" /></svg>
          Bulan Ramadan
        </span>
      </div>

      {mode === 'batang' && !hasMasuk && (
        <p style={{ margin: 0, padding: '10px 12px', borderRadius: '8px', background: '#FFF4EA', color: '#7C2D12', fontSize: '13px' }}>
          Data barang masuk belum tersedia untuk riwayat ini. Unggah ulang kartu stok agar batang barang masuk ikut tampil.
        </p>
      )}

      {/* Grafik (di layar sempit bisa digeser ke samping) */}
      <div style={{ overflowX: 'auto', margin: '0 -4px', padding: '0 4px' }}>
      <div style={{ position: 'relative', minWidth: '640px' }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          tabIndex={0}
          aria-label={`Grafik ${mode === 'garis' ? 'penjualan per produk' : 'barang masuk dan keluar'} per bulan, ${view[0]?.ym ?? ''} sampai ${view[n - 1]?.ym ?? ''}. Gunakan panah kiri dan kanan untuk melihat angka tiap bulan.`}
          style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y', outline: 'none' }}
          onPointerMove={(e) => setHover(indexFromPointer(e))}
          onPointerDown={(e) => setHover(indexFromPointer(e))}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setHover(null)
          }}
          onKeyDown={onKey}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
        >
          {ramadanIdx.map((i) => (
            <rect key={`r${i}`} x={padL + slot * i} y={padT} width={slot} height={plotH} fill="#FDBA74" fillOpacity="0.28" />
          ))}

          {yTicks.map((val) => (
            <g key={val}>
              <line x1={padL} y1={yAt(val)} x2={padL + plotW} y2={yAt(val)} stroke={val === 0 ? '#C9CFD4' : '#E9ECEE'} strokeDasharray={val === 0 ? undefined : '3 3'} />
              <text x={padL - 8} y={yAt(val) + 4} textAnchor="end" fontSize="11" fill="#5B6670">
                {numberFmt.format(val)}
              </text>
            </g>
          ))}

          {view.map((d, i) =>
            i % tickEvery === 0 ? (
              <text key={`x${d.ym}`} x={xAt(i)} y={height - 12} fontSize="11" fill="#5B6670" textAnchor="middle">
                {ymShort(d.ym)}
              </text>
            ) : null,
          )}

          {hover !== null && (
            <rect x={padL + slot * hover} y={padT} width={slot} height={plotH} fill="#17212B" fillOpacity="0.05" />
          )}

          {mode === 'garis' &&
            active.map((p) => (
              <path
                key={p}
                d={view.map((d, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(keluarOf(d, p)).toFixed(1)}`).join(' ')}
                fill="none"
                stroke={colorOf(p)}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}

          {mode === 'garis' && hover !== null && (
            <>
              <line x1={xAt(hover)} y1={padT} x2={xAt(hover)} y2={padT + plotH} stroke="#5B6670" strokeWidth="1" />
              {active.map((p) => (
                <circle key={p} cx={xAt(hover)} cy={yAt(keluarOf(view[hover], p))} r="4.5" fill={colorOf(p)} stroke="#FFFFFF" strokeWidth="2" />
              ))}
            </>
          )}

          {mode === 'batang' &&
            view.map((d, i) => {
              const gap = 2
              const bw = Math.max(2, Math.min(18, (slot * 0.8 - gap) / 2))
              const x0 = xAt(i) - bw - gap / 2
              const vm = sumMasuk(d)
              const vk = sumKeluar(d)
              const dim = hover !== null && hover !== i
              return (
                <g key={d.ym} opacity={dim ? 0.55 : 1}>
                  {hasMasuk && <path d={barPath(x0, yAt(vm), bw, yAt(0) - yAt(vm))} fill={COLOR_MASUK} />}
                  <path d={barPath(x0 + bw + gap, yAt(vk), bw, yAt(0) - yAt(vk))} fill={COLOR_KELUAR} />
                </g>
              )
            })}
        </svg>

        {hovered && (
          <div
            role="status"
            style={{
              position: 'absolute',
              top: '8px',
              left: tipOnLeft ? undefined : `calc(${tipLeftPct}% + 14px)`,
              right: tipOnLeft ? `calc(${100 - tipLeftPct}% + 14px)` : undefined,
              minWidth: '190px',
              padding: '10px 12px',
              borderRadius: '10px',
              background: '#FFFFFF',
              border: '1px solid #E3E6E8',
              boxShadow: '0 6px 18px rgba(23,33,43,0.14)',
              fontSize: '12.5px',
              color: '#3F4A54',
              pointerEvents: 'none',
              zIndex: 2,
            }}
          >
            <div style={{ fontWeight: 700, color: '#17212B', marginBottom: '6px' }}>
              {ymLong(hovered.ym)}
              {hovered.ramadan && <span style={{ marginLeft: '6px', fontWeight: 600, color: '#9A3412' }}>· Ramadan</span>}
            </div>
            {mode === 'garis' ? (
              <>
                {active.map((p) => (
                  <div key={p} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0' }}>
                    <svg width="14" height="6" aria-hidden="true"><line x1="1" y1="3" x2="13" y2="3" stroke={colorOf(p)} strokeWidth="2.5" strokeLinecap="round" /></svg>
                    <strong style={{ color: '#17212B', minWidth: '44px', textAlign: 'right' }}>{numberFmt.format(keluarOf(hovered, p))}</strong>
                    <span>{p}</span>
                  </div>
                ))}
                {active.length > 1 && (
                  <div style={{ borderTop: '1px solid #E9ECEE', marginTop: '6px', paddingTop: '6px' }}>
                    <strong style={{ color: '#17212B' }}>{numberFmt.format(sumKeluar(hovered))}</strong> unit total terjual
                  </div>
                )}
              </>
            ) : (
              <>
                {hasMasuk && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0' }}>
                    <svg width="14" height="6" aria-hidden="true"><line x1="1" y1="3" x2="13" y2="3" stroke={COLOR_MASUK} strokeWidth="3" strokeLinecap="round" /></svg>
                    <strong style={{ color: '#17212B', minWidth: '44px', textAlign: 'right' }}>{numberFmt.format(sumMasuk(hovered))}</strong>
                    <span>Barang masuk</span>
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0' }}>
                  <svg width="14" height="6" aria-hidden="true"><line x1="1" y1="3" x2="13" y2="3" stroke={COLOR_KELUAR} strokeWidth="3" strokeLinecap="round" /></svg>
                  <strong style={{ color: '#17212B', minWidth: '44px', textAlign: 'right' }}>{numberFmt.format(sumKeluar(hovered))}</strong>
                  <span>Barang keluar</span>
                </div>
                {hasMasuk && (
                  <div style={{ borderTop: '1px solid #E9ECEE', marginTop: '6px', paddingTop: '6px' }}>
                    Selisih:{' '}
                    <strong style={{ color: '#17212B' }}>
                      {sumMasuk(hovered) - sumKeluar(hovered) >= 0 ? '+' : '−'}
                      {numberFmt.format(Math.abs(sumMasuk(hovered) - sumKeluar(hovered)))}
                    </strong>{' '}
                    {sumMasuk(hovered) - sumKeluar(hovered) >= 0 ? '(stok bertambah)' : '(stok berkurang)'}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Ringkasan periode terpilih */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: '10px' }}>
        <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#F5F6F4' }}>
          <div style={{ fontSize: '12px', color: '#5B6670' }}>Total terjual ({n} bulan)</div>
          <div style={{ fontSize: '17px', fontWeight: 700, color: '#17212B' }}>{numberFmt.format(totalKeluar)} unit</div>
        </div>
        {hasMasuk && (
          <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#F5F6F4' }}>
            <div style={{ fontSize: '12px', color: '#5B6670' }}>Total barang masuk</div>
            <div style={{ fontSize: '17px', fontWeight: 700, color: '#17212B' }}>{numberFmt.format(totalMasuk)} unit</div>
          </div>
        )}
        {peak && (
          <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#F5F6F4' }}>
            <div style={{ fontSize: '12px', color: '#5B6670' }}>Bulan terlaris</div>
            <div style={{ fontSize: '17px', fontWeight: 700, color: '#17212B' }}>
              {ymLong(peak.ym)} · {numberFmt.format(peak.v)}
            </div>
          </div>
        )}
        {ramadanAvg !== null && (
          <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#FFF4EA' }}>
            <div style={{ fontSize: '12px', color: '#7C2D12' }}>Bulan Ramadan vs bulan biasa</div>
            <div style={{ fontSize: '17px', fontWeight: 700, color: '#17212B' }}>
              {ramadanAvg.toLocaleString('id-ID', { maximumFractionDigits: 1 })}× lebih laris
            </div>
          </div>
        )}
      </div>

      <div>
        <button type="button" className="dc-link" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable}>
          {showTable ? 'Sembunyikan tabel angka' : 'Tampilkan tabel angka'}
        </button>
        {showTable && (
          <div style={{ overflowX: 'auto', marginTop: '10px', maxHeight: '320px', overflowY: 'auto' }}>
            <table className="dc-table">
              <thead>
                <tr>
                  <th>Bulan</th>
                  {active.map((p) => (
                    <th key={p} className="num">{p}</th>
                  ))}
                  {hasMasuk && <th className="num">Masuk (dipilih)</th>}
                  <th className="num">Keluar (dipilih)</th>
                </tr>
              </thead>
              <tbody>
                {view.map((d) => (
                  <tr key={d.ym}>
                    <td>
                      {ymLong(d.ym)}
                      {d.ramadan ? ' · Ramadan' : ''}
                    </td>
                    {active.map((p) => (
                      <td key={p} className="num">{numberFmt.format(keluarOf(d, p))}</td>
                    ))}
                    {hasMasuk && <td className="num">{numberFmt.format(sumMasuk(d))}</td>}
                    <td className="num" style={{ fontWeight: 700 }}>{numberFmt.format(sumKeluar(d))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
