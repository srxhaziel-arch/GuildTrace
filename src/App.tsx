import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  ListChecks,
  History,
  Map as MapIcon,
  Users,
  WifiOff,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import MapHistory from './MapHistory';

type Guild = { name: string };
type MapEntry = {
  id: string;
  map: string;
  guilds: Guild[];
  lastEdited?: string;
};

const RADAR_KEY = 'black-zone';

function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').trim();
}

function toDbGuilds(guilds: Guild[]) {
  return guilds.filter((g) => g.name.trim()).map((g) => ({
    name: g.name.trim(),
  }));
}

function LoadingMaps() {
  return (
    <div className="loading-maps" role="status" aria-label="Cargando mapas">
      <span className="sr-only">Cargando mapas y gremios…</span>
      <table aria-hidden="true">
        <thead><tr><th>MAPA</th><th>GREMIOS</th><th className="actions-header" /></tr></thead>
        <tbody>
          {Array.from({ length: 7 }, (_, index) => (
            <tr className="skeleton-row" key={index}>
              <td className="map-cell">
                <span className="skeleton skeleton-name" />
                <span className="skeleton skeleton-count" />
              </td>
              <td><div className="skeleton-guilds">
                {Array.from({ length: index % 3 + 2 }, (_, guildIndex) =>
                  <span className="skeleton skeleton-chip" key={guildIndex} />)}
              </div></td>
              <td className="actions-cell"><span className="skeleton skeleton-button" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function App() {
  const [data, setData] = useState<MapEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [editingMap, setEditingMap] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const mapInput = useRef<HTMLInputElement>(null);
  const guildInputs = useRef<(HTMLInputElement | null)[]>([]);
  const noticeTimeout = useRef<number>();
  const [formError, setFormError] = useState('');
  const editorDialog = useRef<HTMLDialogElement>(null);
  const [mapName, setMapName] = useState('');
  const [guilds, setGuilds] = useState<Guild[]>([{ name: '' }]);
  const [bulkGuilds, setBulkGuilds] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const bulkInput = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [dataError, setDataError] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [deleting, setDeleting] = useState(false);
  const [formBaseline, setFormBaseline] = useState(JSON.stringify(['', [{ name: '' }]]));
  const dirty = Boolean(bulkGuilds.trim()) || JSON.stringify([mapName, guilds]) !== formBaseline;
  const busy = saving || deleting;

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  useEffect(() => {
    const dialog = editorDialog.current;
    if (!editorOpen || !dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    mapInput.current?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [editorOpen]);

  const filteredData = useMemo(() => {
    const query = searchText(search);
    return data.flatMap((item) => {
      const matchesMap = !query || searchText(item.map).includes(query);
      const visibleGuilds = matchesMap
        ? item.guilds
        : item.guilds.filter((guild) => searchText(guild.name).includes(query));
      return matchesMap || visibleGuilds.length ? [{ ...item, visibleGuilds }] : [];
    });
  }, [data, search]);

  const visibleSelectionCount = filteredData.filter((item) => selected.has(item.id)).length;
  const allVisibleSelected = filteredData.length > 0 && visibleSelectionCount === filteredData.length;

  const flash = useCallback((message: string) => {
    window.clearTimeout(noticeTimeout.current);
    setNotice(message);
    noticeTimeout.current = window.setTimeout(() => setNotice(''), 4000);
  }, []);

  useEffect(() => () => window.clearTimeout(noticeTimeout.current), []);

  const loadAll = useCallback(async () => {
    const { data: rows, error } = await supabase
      .from('mapas_hideouts')
      // El id secuencial conserva el orden de inserción de los gremios, también al recargar.
      .select('map, guild_name, lastEdited')
      .eq('radar', RADAR_KEY)
      .order('id', { ascending: true });

    if (error) {
      setDataError(true);
      flash('No se pudieron actualizar los datos. Puedes reintentar.');
      return;
    }

    const mapDict = new Map<string, MapEntry>();
    const grouped: MapEntry[] = [];

    for (const row of rows ?? []) {
      if (!row.map) continue;
      let entry = mapDict.get(row.map);
      if (!entry) {
        entry = { id: row.map, map: row.map, guilds: [], lastEdited: row.lastEdited ?? undefined };
        mapDict.set(row.map, entry);
        grouped.push(entry);
      }
      if (row.guild_name) entry.guilds.push({ name: row.guild_name });
    }

    grouped.sort((a, b) => a.map.localeCompare(b.map, 'es', { sensitivity: 'base' }));

    setData(grouped);
    setDataError(false);
  }, [flash]);

  useEffect(() => {
    let mounted = true;

    loadAll().finally(() => {
      if (mounted) setLoading(false);
    });

    const channel = supabase
      .channel('mapas_hideouts_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mapas_hideouts' },
        () => {
          if (mounted) loadAll();
        },
      )
      .subscribe((status) => {
        if (mounted) {
          if (status === 'SUBSCRIBED') void loadAll();
        }
      });

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }, [loadAll, online]);

  useEffect(() => {
    document.documentElement.classList.add('dark');
  }, []);

  function clearForm() {
    setEditorOpen(false);
    setFormError('');
    setFormBaseline(JSON.stringify(['', [{ name: '' }]]));
    setEditingMap(null);
    setMapName('');
    setGuilds([{ name: '' }]);
    setBulkGuilds('');
    setBulkOpen(false);
    setBulkMessage('');
  }

  function canLeaveForm() {
    return !busy && (!dirty || window.confirm('Tienes cambios sin guardar. ¿Quieres descartarlos?'));
  }

  function resetForm() {
    if (canLeaveForm()) {
      clearForm();
      setSaveStatus('idle');
    }
  }

  function clearSearch() {
    setSearch('');
    searchInput.current?.focus();
  }

  function toggleVisibleSelection() {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const item of filteredData) {
        if (allVisibleSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  }

  function beginAdd() {
    if (!canLeaveForm()) return;
    clearForm();
    setSaveStatus('idle');
    setNotice('');
    setSelectMode(false);
    setSelected(new Set());
    setEditorOpen(true);
  }

  function beginEdit(item: MapEntry) {
    if (editingMap === item.id) return;
    if (!canLeaveForm()) return;
    const initialGuilds = item.guilds.length ? item.guilds : [{ name: '' }];
    setFormBaseline(JSON.stringify([item.map, initialGuilds]));
    setSaveStatus('idle');
    setEditorOpen(true);
    setNotice('');
    setEditingMap(item.id);
    setMapName(item.map);
    setGuilds(initialGuilds);
  }

  function addPastedGuilds() {
    const existing = guilds.filter((guild) => guild.name.trim());
    const keyFor = (name: string) => name.trim().normalize('NFC').toLocaleLowerCase('es');
    const names = new Set(existing.map((guild) => keyFor(guild.name)));
    const added: Guild[] = [];
    let duplicates = 0;

    for (const value of bulkGuilds.split(/[,\r\n]+/)) {
      const name = value.trim();
      if (!name) continue;
      const key = keyFor(name);
      if (names.has(key)) {
        duplicates++;
      } else {
        names.add(key);
        added.push({ name });
      }
    }

    if (added.length) {
      setGuilds([...existing, ...added]);
      setBulkGuilds('');
      setBulkOpen(false);
      setFormError('');
      requestAnimationFrame(() => guildInputs.current[existing.length]?.focus());
    } else {
      bulkInput.current?.focus();
    }

    const count = added.length === 1 ? '1 gremio listo para revisar.' : `${added.length} gremios listos para revisar.`;
    const skipped = duplicates === 1 ? '1 duplicado omitido.' : `${duplicates} duplicados omitidos.`;
    setBulkMessage(added.length ? `${count}${duplicates ? ` ${skipped}` : ''}`
      : duplicates ? `Ya tienes esos gremios. ${skipped}` : 'Escribe o pega al menos un nombre.');
  }

  async function saveEntry() {
    if (busy || !online) return;
    const name = mapName.trim();
    const cleanGuilds = toDbGuilds(guilds);
    setFormError('');
    if (bulkGuilds.trim()) {
      setFormError('Añade la lista pegada a los campos de gremios antes de guardar.');
      setBulkOpen(true);
      requestAnimationFrame(() => bulkInput.current?.focus());
      return;
    }
    if (!name) {
      setFormError('Escribe el nombre del mapa.');
      mapInput.current?.focus();
      return;
    }
    if (!cleanGuilds.length) {
      setFormError('Agrega al menos un gremio.');
      guildInputs.current[0]?.focus();
      return;
    }
    if (data.some((item) => item.id !== editingMap && searchText(item.map) === searchText(name))) {
      setFormError('Ya existe un mapa con ese nombre. Abre su ficha para editarlo.');
      mapInput.current?.focus();
      return;
    }
    setSaving(true);
    setSaveStatus('idle');
    const lastEdited = new Date().toLocaleString('es-ES');

    try {
      const { error } = await supabase.rpc('guildtrace_save_map', {
        p_previous: editingMap,
        p_map: name,
        p_guilds: cleanGuilds.map((guild) => guild.name),
        p_edited: lastEdited,
      });
      if (error?.code === '23505') {
        setFormError('Ya existe un mapa con ese nombre. Abre su ficha para editarlo.');
        return;
      }
      if (error?.code === 'P0002') {
        setFormError('El mapa ya no está activo. Revisa el historial antes de volver a agregarlo.');
        return;
      }
      if (error) throw error;

      flash(editingMap ? 'Mapa actualizado' : 'Mapa agregado');
      clearForm();
      setSaveStatus('saved');
      await loadAll();
    } catch {
      setSaveStatus('error');
      flash('No se pudo guardar el mapa. Revisa la conexión antes de reintentar.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelected() {
    if (!selected.size || busy || !online) return;
    if (dirty && !canLeaveForm()) return;
    const hiddenCount = selected.size - visibleSelectionCount;
    const hiddenNote = hiddenCount ? ` ${hiddenCount} no aparecen en la búsqueda actual.` : '';
    const description = selected.size === 1 ? 'el mapa seleccionado' : `los ${selected.size} mapas seleccionados`;
    if (!window.confirm(`¿Mover al historial ${description}?${hiddenNote} Podrás recuperarlo o quitarlo definitivamente desde allí.`)) return;
    setDeleting(true);
    const { data: deletedCount, error } = await supabase.rpc('guildtrace_delete_maps', {
      p_maps: Array.from(selected),
    });
    setDeleting(false);
    if (error) {
      flash('No se pudieron mover los mapas al historial.');
      return;
    }
    clearForm();
    flash(deletedCount === 1 ? 'Mapa movido al historial.' : deletedCount > 1
      ? `${deletedCount} mapas movidos al historial.` : 'Los mapas seleccionados ya no están activos.');
    setSelected(new Set());
    setSelectMode(false);
    await loadAll();
  }

  function exitSelectMode() {
    setSelected(new Set());
    setSelectMode(false);
  }

  function toggleSelection(mapId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(mapId)) next.delete(mapId);
      else next.add(mapId);
      return next;
    });
  }

  const editor = (
    <form className="editor-card" onSubmit={(event) => { event.preventDefault(); void saveEntry(); }}>
      <fieldset disabled={busy} className="editor-fields">
        <div className="editor-title">
          <div>
            <h2 id="map-editor-title">{editingMap ? 'Editar mapa' : 'Agregar mapa'}</h2>
          </div>
          <button type="button" className="clear-button" onClick={resetForm} aria-label="Cerrar formulario">
            <X size={15} /> Cerrar
          </button>
        </div>
        <div className="editor-grid">
          <label>
            Nombre del mapa
            <input
              ref={mapInput}
              value={mapName}
              onChange={(event) => setMapName(event.target.value)}
              placeholder="Ej. Avalancha Ravine"
            />
          </label>
          <div>
            <div className="field-label">Gremios <span className="field-count">{guilds.length}</span></div>
            <p className="field-hint">Se mostrarán en este mismo orden.</p>
            <div className="guild-bulk">
              <button type="button" className="secondary-button" aria-expanded={bulkOpen} aria-controls="guild-bulk-input"
                onClick={() => {
                  setBulkOpen(!bulkOpen);
                  if (!bulkOpen) requestAnimationFrame(() => bulkInput.current?.focus());
                }}>
                <ClipboardPaste size={16} aria-hidden="true" /> Pegar lista de gremios
              </button>
              <div id="guild-bulk-input" hidden={!bulkOpen} className="guild-bulk-input">
                <label htmlFor="guild-bulk-text">Separa los nombres con comas o saltos de línea.</label>
                <textarea id="guild-bulk-text" ref={bulkInput} rows={3} value={bulkGuilds}
                  placeholder="ifures, free ber, smogg" onChange={(event) => setBulkGuilds(event.target.value)} />
                <div className="guild-bulk-actions">
                  <button type="button" className="secondary-button" disabled={!bulkGuilds.trim()} onClick={addPastedGuilds}>Añadir a la lista</button>
                  <button type="button" className="clear-button" onClick={() => {
                    setBulkGuilds('');
                    setBulkOpen(false);
                    setBulkMessage('');
                    setFormError('');
                  }}>Cancelar</button>
                </div>
              </div>
              <p className={bulkMessage ? 'field-hint guild-bulk-status' : 'sr-only'} role="status">{bulkMessage}</p>
            </div>
            {guilds.map((guild, index) => (
              <div className="guild-input-row" key={index}>
                <input
                  ref={(input) => { guildInputs.current[index] = input; }}
                  aria-label={`Gremio ${index + 1}`}
                  value={guild.name}
                  onChange={(event) =>
                    setGuilds(
                      guilds.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, name: event.target.value } : item,
                      ),
                    )
                  }
                  placeholder="Nombre del gremio"
                />
                {guilds.length > 1 && (
                  <button
                    type="button"
                    className="remove-button"
                    onClick={() => setGuilds(guilds.filter((_, itemIndex) => itemIndex !== index))}
                    aria-label={`Quitar gremio ${index + 1}`}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="add-guild" onClick={() => {
              setGuilds([...guilds, { name: '' }]);
              requestAnimationFrame(() => guildInputs.current[guilds.length]?.focus());
            }}>
              <Plus size={15} /> Agregar otro gremio
            </button>
          </div>
        </div>
        <div className="editor-footer">
          <div className="editor-actions">
            <button type="submit" className="primary-button" disabled={busy || !online}>
              {saving ? <Loader2 size={17} className="spin" /> : <Plus size={17} />}{' '}
              {saving ? 'Guardando…' : editingMap ? 'Guardar cambios' : 'Agregar'}
            </button>
            <button type="button" className="clear-button" onClick={resetForm}>
              Cancelar
            </button>
          </div>
          <p className="form-status" role="status">
            {!online ? 'Sin conexión. Tu edición sigue abierta; espera a reconectar para guardar.' : saving ? 'Guardando cambios…' : saveStatus === 'error' ? 'No se pudo guardar. Tus cambios siguen en el formulario.' : dirty ? 'Cambios sin guardar' : saveStatus === 'saved' ? 'Cambios guardados' : 'Completa los datos del mapa.'}
          </p>
          {formError && <p className="form-notice" role="alert">{formError}</p>}
        </div>
      </fieldset>
    </form>
  );

  return (
    <div className="app-shell theme-dark">
      <main className="main-content">
        <header className="topbar">
          <div className="brand-header">
            <div className="brand-mark">
              <img
                src="/brand/guildtrace-logo-64.6a5e6cc871.webp"
                srcSet="/brand/guildtrace-logo-64.6a5e6cc871.webp 64w, /brand/guildtrace-logo-128.203dae3659.webp 128w"
                sizes="38px"
                width={38}
                height={38}
                decoding="async"
                alt=""
                className="brand-logo"
              />
            </div>
            <div className="brand-text">
              <h1>GuildTrace</h1>
            </div>
          </div>
          <nav className="view-switch" aria-label="Secciones de GuildTrace">
            <button className="secondary-button" aria-pressed={!showHistory} disabled={busy} onClick={() => setShowHistory(false)}><MapIcon size={17} aria-hidden="true" /> Mapas</button>
            <button className="secondary-button" aria-pressed={showHistory} disabled={busy} onClick={() => setShowHistory(true)}><History size={17} aria-hidden="true" /> Historial</button>
          </nav>
          {(!online || dataError || saving || dirty || saveStatus === 'saved') && (
            <div className={`connection-status ${!online || dataError ? 'connection-warning' : ''}`} role="status">
              {!online ? <WifiOff size={16} /> : saving ? <Loader2 size={16} className="spin" /> : !dirty && saveStatus === 'saved' ? <Check size={16} /> : null}
              {!online ? 'Sin conexión' : dataError ? 'Error al actualizar' : saving ? 'Guardando…' : dirty ? 'Sin guardar' : 'Guardado'}
            </div>
          )}
        </header>
        {(!online || dataError) && (
          <div className="connection-banner" role="status">
            <span>{!online ? 'Sin conexión. Conservamos tu edición abierta; no cierres esta pestaña. Guardar y eliminar estarán disponibles al reconectar.' : 'No se pudieron actualizar los mapas. Se muestran los últimos datos cargados.'}</span>
            {online && <button className="secondary-button" onClick={() => void loadAll()}>Reintentar</button>}
          </div>
        )}

        {showHistory ? <MapHistory online={online} onRestore={loadAll} /> : <>
        <section className="page-heading" aria-labelledby="maps-title">
          <div className="heading-tools">
            <h2 id="maps-title">Mapas</h2>
            <button className="primary-button" onClick={beginAdd} disabled={busy} aria-haspopup="dialog" aria-controls="map-editor">
              <Plus size={17} /> Agregar mapa
            </button>
          </div>
            <div className="summary-stats" role="status" aria-label="Resumen de resultados">
              <div className="stat-card">
                <MapIcon size={19} aria-hidden="true" />
                <span>{search.trim() ? `Mapas de ${data.length}` : 'Mapas'}</span>
                <strong>{loading ? '…' : filteredData.length}</strong>
              </div>
              <div className="stat-card">
                <Users size={19} aria-hidden="true" />
                <span>Gremios</span>
                <strong>{loading ? '…' : filteredData.reduce((sum, item) => sum + item.visibleGuilds.length, 0)}</strong>
              </div>
            </div>
        </section>

        <section className="content-card" aria-busy={loading}>
          <div className="toolbar">
            <div className="search-wrap">
              <Search size={18} aria-hidden="true" />
              <input
                ref={searchInput}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Buscar mapa o gremio"
                disabled={busy}
                placeholder="Buscar mapa o gremio…"
              />
              {search && (
                <button className="search-clear" onClick={clearSearch} disabled={busy} aria-label="Limpiar búsqueda">
                  <X size={17} aria-hidden="true" />
                </button>
              )}
            </div>
            {selectMode ? (
              <>
                <button
                  className="delete-button"
                  onClick={deleteSelected}
                  disabled={selected.size === 0 || busy || !online}
                >
                  <Trash2 size={15} /> {deleting ? 'Moviendo…' : `Mover al historial (${selected.size})`}
                </button>
                <button className="clear-button cancel-select-button" onClick={exitSelectMode} disabled={busy}>
                  <X size={15} /> Cancelar
                </button>
              </>
            ) : (
              <button className="secondary-button" onClick={() => { if (canLeaveForm()) { clearForm(); setSelectMode(true); } }} disabled={busy}>
                <ListChecks size={16} /> Seleccionar mapas
              </button>
            )}
          </div>
          {selectMode && (
            <div className="selection-bar">
              <button className="secondary-button" onClick={toggleVisibleSelection} disabled={busy || !filteredData.length}>
                {allVisibleSelected ? 'Deseleccionar visibles' : 'Seleccionar visibles'}
              </button>
              <span role="status">
                {selected.size} {selected.size === 1 ? 'mapa seleccionado' : 'mapas seleccionados'}
                {selected.size > visibleSelectionCount && ` · ${selected.size - visibleSelectionCount} fuera de la búsqueda`}
              </span>
            </div>
          )}
          <div className="table-wrap">
            {loading ? (
              <LoadingMaps />
            ) : (
              <table>
                <thead>
                  <tr>
                    {selectMode && <th className="checkbox-col"></th>}
                    <th>MAPA</th>
                    <th>GREMIOS</th>
                    <th className="actions-header"></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredData.map((item) => (
                    <tr
                      key={item.id}
                      className={`map-row ${selectMode ? 'row-selectable' : ''} ${selected.has(item.id) ? 'row-selected' : ''}`}
                      onClick={selectMode && !busy ? () => toggleSelection(item.id) : undefined}
                    >
                      {selectMode && (
                        <td className="checkbox-col">
                          <input
                            type="checkbox"
                            disabled={busy}
                            aria-label={`Seleccionar ${item.map}`}
                            onClick={(event) => event.stopPropagation()}
                            checked={selected.has(item.id)}
                            onChange={() => toggleSelection(item.id)}
                          />
                        </td>
                      )}
                      <td className="map-cell">
                        <strong>{item.map}</strong>
                        <span className="guild-count">
                          {item.visibleGuilds.length < item.guilds.length
                            ? `${item.visibleGuilds.length} de ${item.guilds.length} gremios`
                            : `${item.guilds.length} ${item.guilds.length === 1 ? 'gremio' : 'gremios'}`}
                        </span>
                      </td>
                      <td>
                        <div className="guild-list">
                          {item.visibleGuilds.map((guild, index) => (
                            <div className="guild-row" key={`${guild.name}-${index}`}>
                              <i />
                              <strong>{guild.name}</strong>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="actions-cell">
                        <button
                          className="secondary-button action-edit-btn"
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (selectMode) toggleSelection(item.id);
                            else beginEdit(item);
                          }}
                          title={selectMode ? 'Seleccionar mapa para eliminar' : 'Editar mapa'}
                          aria-label={selectMode ? undefined : `Editar ${item.map}`}
                          aria-pressed={selectMode ? selected.has(item.id) : undefined}
                          aria-haspopup={selectMode ? undefined : 'dialog'}
                          aria-controls={selectMode ? undefined : 'map-editor'}
                        >
                          {selectMode ? (selected.has(item.id) ? 'Quitar selección' : 'Seleccionar') : <><Pencil size={13} /> Editar</>}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!filteredData.length && (
                    <tr>
                      <td colSpan={selectMode ? 4 : 3} className="empty-state">
                        <strong>{dataError && !data.length ? 'No se pudieron cargar los mapas' : search ? 'No se encontraron resultados' : 'Todavía no hay mapas'}</strong>
                        <span>
                          {dataError && !data.length ? 'Reintenta la carga desde el aviso superior.' : search
                            ? 'Prueba con otro término de búsqueda.'
                            : 'Pulsa «Agregar mapa» para registrar el primero.'}
                        </span>
                        {search.trim() && !(dataError && !data.length) && (
                          <button className="secondary-button" onClick={clearSearch}>Limpiar búsqueda</button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </section>
        </>}
      </main>
      <dialog
        ref={editorDialog}
        id="map-editor"
        className="map-editor-dialog"
        aria-labelledby="map-editor-title"
        onCancel={(event) => { event.preventDefault(); resetForm(); }}
      >
        {editorOpen && editor}
      </dialog>
      {!editorOpen && <div className={notice ? 'toast' : 'sr-only'} role="status">{notice}</div>}
    </div>
  );
}

export default App;
