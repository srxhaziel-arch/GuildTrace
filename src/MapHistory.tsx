import { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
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
const PAGE_SIZE = 25;
const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

export default function MapHistory({ online, onRestore }: {
  online: boolean;
  onRestore: () => Promise<void>;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    const request = supabase.from('guildtrace_map_history')
      .select('id, map, action, entries, created_at, restored_at')
      .order('id', { ascending: false })
      .range(0, limit);
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (signal?.aborted) return;
    setLoadError(Boolean(error));
    if (!error) setEntries(data ?? []);
    setLoading(false);
  }, [limit]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, online]);

  async function manage(entry: HistoryEntry, restore: boolean) {
    if (!online || busy !== null || loading) return;
    if (!restore && !window.confirm(`¿Quitar definitivamente «${entry.map}» del historial? Si queda pendiente de recuperar, se perderá esa copia.`)) return;
    setBusy(entry.id);
    setMessage('');
    try {
      const { error } = await supabase.rpc('guildtrace_manage_history', { p_id: entry.id, p_restore: restore });
      if (error) {
        setMessage(error.code === '23505' ? 'Ya hay un mapa activo con ese nombre. Se conservó la copia del historial.'
          : error.code === 'P0002' ? 'Esta entrada ya no está disponible para recuperar.'
          : 'No se pudo completar la acción. Inténtalo de nuevo.');
      } else {
        setMessage(restore ? 'Mapa recuperado con sus gremios.' : 'Entrada quitada del historial.');
        if (restore) await onRestore();
      }
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="content-card history-panel" aria-labelledby="history-title">
      <header className="history-heading">
        <h2 id="history-title">Historial de mapas</h2>
        <p>Consulta los mapas agregados, borrados y recuperados.</p>
      </header>
      <div role="status" className={message ? 'history-message' : 'sr-only'}>{message}</div>
      {loadError && <p role="alert" className="history-message">No se pudo cargar el historial. <button className="secondary-button" disabled={!online || loading || busy !== null} onClick={() => void load()}>Reintentar</button></p>}
      {loading && <p role="status" className="history-message">Cargando historial…</p>}
      {!loading && !loadError && entries.length === 0 && <p className="history-message">Todavía no hay movimientos registrados.</p>}
      <ul className="history-list" aria-busy={loading}>
        {entries.slice(0, limit).map((entry) => {
          const recoverable = entry.action === 'deleted' && !entry.restored_at;
          return (
            <li key={entry.id}>
              <div className="history-entry">
                <div className="history-meta">
                  <span>{entry.restored_at ? 'Borrado · Recuperado' : labels[entry.action]}</span>
                  <time dateTime={entry.created_at}>{dateFormat.format(new Date(entry.created_at))}</time>
                </div>
                <h3>{entry.map}</h3>
                <p>{entry.entries.map((item) => item.guild_name).filter(Boolean).join(' · ') || 'Sin gremios'}</p>
              </div>
              <div className="history-actions">
                {recoverable && <button className="secondary-button" disabled={!online || busy !== null || loading} onClick={() => void manage(entry, true)}>
                  <RotateCcw size={15} /> Recuperar
                </button>}
                <button className="clear-button" disabled={!online || busy !== null || loading} onClick={() => void manage(entry, false)}>
                  <Trash2 size={15} /> Quitar del historial
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {entries.length > limit && <button className="secondary-button history-more" disabled={!online || loading || busy !== null} onClick={() => setLimit(limit + PAGE_SIZE)}>Ver más</button>}
    </section>
  );
}
