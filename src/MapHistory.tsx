import { useCallback, useEffect, useState } from 'react';
import { History, ListChecks, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type HistoryEntry = {
  id: number;
  map: string;
  action: 'added' | 'deleted' | 'restored';
  entries: { guild_name: string | null }[];
  created_at: string;
  restored_at: string | null;
};

const labels = { added: 'Agregado', deleted: 'Borrado', restored: 'Recuperado' };
const statusIcons = { added: Plus, deleted: Trash2, restored: RotateCcw };
const PAGE_SIZE = 25;
const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

const filters = [
  { value: 'all', label: 'Todos' },
  { value: 'deleted', label: 'Borrados' },
  { value: 'added', label: 'Agregados' },
  { value: 'restored', label: 'Recuperados' },
] as const;

function historyQuery<Columns extends string>(columns: Columns, name: string, since: string) {
  const query = supabase.from('guildtrace_map_history').select(columns);
  if (name) query.ilike('map', `%${name.replace(/[\\%_*]/g, '\\$&')}%`);
  if (since) query.gte('created_at', since);
  return query;
}

export default function MapHistory({ online, onRestore }: {
  online: boolean;
  onRestore: () => Promise<void>;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [allSelected, setAllSelected] = useState(false);
  const [name, setName] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [period, setPeriod] = useState('all');
  const [since, setSince] = useState('');
  const [status, setStatus] = useState<typeof filters[number]['value']>('all');
  const canSelect = status === 'all' || status === 'deleted';
  const filtered = Boolean(name || since || status !== 'all');
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    const request = historyQuery('id, map, action, entries, created_at, restored_at', name, since)
      .order('id', { ascending: false })
      .range(0, limit);
    if (status !== 'all') request.eq('action', status);
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (signal?.aborted) return;
    setLoadError(Boolean(error));
    if (!error) setEntries(data ?? []);
    setLoading(false);
  }, [limit, name, since, status]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, online]);

  function resetFilterResults() {
    setSelected(new Set());
    setAllSelected(false);
    setLimit(PAGE_SIZE);
    setMessage('');
  }

  function toggleSelection(id: number) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAllSelected(false);
    setSelected(next);
  }

  async function selectAll() {
    if (allSelected) {
      setSelected(new Set());
      setAllSelected(false);
      return;
    }
    setBusy(true);
    setMessage('');
    const ids = new Set<number>();
    let before: number | undefined;
    try {
      while (true) {
        const query = historyQuery('id', name, since).eq('action', 'deleted').is('restored_at', null)
          .order('id', { ascending: false }).limit(100);
        const { data, error } = await (before === undefined ? query : query.lt('id', before));
        if (error) {
          setMessage('No se pudieron seleccionar todos los mapas. Inténtalo de nuevo.');
          return;
        }
        for (const entry of data) ids.add(entry.id);
        if (data.length < 100) break;
        before = data[data.length - 1].id;
      }
      setSelected(ids);
      setAllSelected(ids.size > 0);
      if (!ids.size) setMessage('No hay mapas borrados pendientes de recuperar.');
    } finally {
      setBusy(false);
    }
  }

  async function manage(ids: number[], restore: boolean, name?: string) {
    if (!online || busy || loading || ids.length === 0) return;
    const label = name ? `«${name}»` : ids.length === 1 ? 'el mapa seleccionado' : `los ${ids.length} mapas seleccionados`;
    if (!restore && !window.confirm(`¿Eliminar definitivamente ${label}? Ya no podrás recuperar las copias eliminadas.`)) return;
    setBusy(true);
    setMessage('');
    const done = new Set<number>();
    let conflicts = 0;
    let unavailable = 0;
    try {
      for (const id of ids) {
        const { error } = await supabase.rpc('guildtrace_manage_history', { p_id: id, p_restore: restore });
        if (!error) done.add(id);
        else if (error.code === '23505') conflicts++;
        else if (error.code === 'P0002') unavailable++;
      }
      setSelected((previous) => new Set(Array.from(previous).filter((id) => !done.has(id))));
      setAllSelected(false);
      const failureCount = ids.length - done.size;
      const result = done.size === 1
        ? restore ? '1 mapa recuperado.' : '1 mapa eliminado definitivamente.'
        : restore ? `${done.size} mapas recuperados.` : `${done.size} mapas eliminados definitivamente.`;
      const details = [
        done.size ? result : '',
        conflicts ? `${conflicts} sin recuperar porque ya hay mapas activos con esos nombres.` : '',
        unavailable ? `${unavailable} ya no están disponibles para recuperar.` : '',
        failureCount > conflicts + unavailable ? 'Algunas acciones fallaron. Puedes volver a intentarlo.' : '',
      ];
      setMessage(details.filter(Boolean).join(' '));
      if (restore && done.size) await onRestore();
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="content-card history-panel" aria-labelledby="history-title">
      <header className="history-heading">
        <h2 id="history-title">Historial de mapas</h2>
      </header>
      <div className="history-filters">
        <form className="history-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          resetFilterResults();
          setName(searchInput.trim());
        }}>
          <div className="search-wrap">
            <Search size={17} aria-hidden="true" />
            <input value={searchInput} disabled={busy} onChange={(event) => setSearchInput(event.target.value)}
              aria-label="Buscar mapa en el historial" placeholder="Buscar un mapa en el historial" />
            {(searchInput || name) && <button type="button" className="search-clear" aria-label="Limpiar búsqueda"
              disabled={busy} onClick={() => {
                resetFilterResults();
                setSearchInput('');
                setName('');
              }}><X size={16} aria-hidden="true" /></button>}
          </div>
          <button className="secondary-button" disabled={busy}>Buscar</button>
        </form>
        <select className="history-period" aria-label="Periodo del historial" value={period} disabled={busy} onChange={(event) => {
          const value = event.target.value;
          resetFilterResults();
          setPeriod(value);
          setSince(value === 'all' ? '' : new Date(Date.now() - Number(value) * 86_400_000).toISOString());
        }}>
          <option value="all">Cualquier fecha</option>
          <option value="7">Últimos 7 días</option>
          <option value="30">Últimos 30 días</option>
        </select>
        <div className="history-status-filters" role="group" aria-label="Estado del mapa">
          {filters.map((filter) => <button key={filter.value} className="secondary-button" aria-pressed={status === filter.value}
            disabled={busy} onClick={() => {
              resetFilterResults();
              setStatus(filter.value);
              if (filter.value === 'added' || filter.value === 'restored') setSelectMode(false);
            }}>{filter.label}</button>)}
        </div>
      </div>
      {canSelect && <div className="history-selection">
        {selectMode ? <>
          <button className="secondary-button" disabled={!online || loading || busy} onClick={() => void selectAll()}>
            {allSelected ? 'Deseleccionar todo' : 'Seleccionar todo'}
          </button>
          <span role="status">{selected.size} {selected.size === 1 ? 'seleccionado' : 'seleccionados'}</span>
          <button className="secondary-button" disabled={!online || loading || busy || !selected.size} onClick={() => void manage([...selected], true)}>
            <RotateCcw size={15} /> Recuperar seleccionados
          </button>
          <button className="clear-button history-danger" disabled={!online || loading || busy || !selected.size} onClick={() => void manage([...selected], false)}>
            <Trash2 size={15} /> Eliminar definitivamente
          </button>
          <button className="clear-button" disabled={busy} onClick={() => {
            setSelectMode(false);
            setSelected(new Set());
            setAllSelected(false);
          }}>Cancelar selección</button>
        </> : <button className="secondary-button" disabled={loading || busy} onClick={() => setSelectMode(true)}><ListChecks size={16} aria-hidden="true" /> Seleccionar mapas</button>}
      </div>}
      <div role="status" className={message ? 'history-message' : 'sr-only'}>{message}</div>
      {loadError && <p role="alert" className="history-message">No se pudo cargar el historial. <button className="secondary-button" disabled={!online || loading || busy} onClick={() => void load()}>Reintentar</button></p>}
      {loading && <p role="status" className="history-message">Cargando historial…</p>}
      {!loading && !loadError && entries.length === 0 && <div className="history-empty"><History size={25} aria-hidden="true" /><p>{filtered ? 'No hay movimientos que coincidan con los filtros.' : 'Todavía no hay movimientos registrados.'}</p></div>}
      <ul className="history-list" aria-busy={loading}>
        {entries.slice(0, limit).map((entry) => {
          const recoverable = entry.action === 'deleted' && !entry.restored_at;
          const status = entry.restored_at ? 'restored' : entry.action;
          const StatusIcon = statusIcons[status];
          return (
            <li key={entry.id} className={selected.has(entry.id) ? 'history-selected' : undefined}>
              <span className={`history-icon history-${status}`}><StatusIcon size={17} aria-hidden="true" /></span>
              <div className="history-entry">
                <div className="history-meta">
                  <span className={`history-badge history-${status}`}>{entry.restored_at ? 'Borrado · Recuperado' : labels[entry.action]}</span>
                  <time dateTime={entry.created_at}>{dateFormat.format(new Date(entry.created_at))}</time>
                </div>
                <h3>{entry.map}</h3>
                <p>{entry.entries.map((item) => item.guild_name).filter(Boolean).join(' · ') || 'Sin gremios'}</p>
              </div>
              {recoverable && selectMode && <label className="history-check">
                <input type="checkbox" checked={selected.has(entry.id)} disabled={busy || loading} onChange={() => toggleSelection(entry.id)} />
                <span>Seleccionar<span className="sr-only"> {entry.map}</span></span>
              </label>}
              {recoverable && !selectMode && <div className="history-actions">
                <button className="secondary-button" disabled={!online || busy || loading} onClick={() => void manage([entry.id], true, entry.map)}>
                  <RotateCcw size={15} /> Recuperar
                </button>
                <button className="clear-button history-danger" disabled={!online || busy || loading} onClick={() => void manage([entry.id], false, entry.map)}>
                  <Trash2 size={15} /> Eliminar definitivamente
                </button>
              </div>}
            </li>
          );
        })}
      </ul>
      {entries.length > limit && <button className="secondary-button history-more" disabled={!online || loading || busy} onClick={() => setLimit(limit + PAGE_SIZE)}>Ver más</button>}
    </section>
  );
}
