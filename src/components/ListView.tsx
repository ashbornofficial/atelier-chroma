import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { PRINTS } from '../data/prints';
import type { ScreenRect } from '../scene/SilkRoomScene';
import { CropThumbnail } from './CropThumbnail';
import { formatMoney, printSlug, type Catalog } from '../store/model';

interface ListViewProps {
  open: boolean;
  savedOnly: boolean;
  searchRequest: number;
  saved: number[];
  catalog: Catalog;
  canViewRoom: boolean;
  onSelectPrint: (printId: number, sourceRect: ScreenRect) => void;
  onShowAll: () => void;
  onGallery: () => void;
}

const years = [...new Set(PRINTS.map(print => print.year))].sort((a, b) => b - a);
type SortOrder = 'collection' | 'low' | 'high' | 'recent';

export function ListView({
  open, savedOnly, searchRequest, saved, catalog, canViewRoom, onSelectPrint, onShowAll, onGallery,
}: ListViewProps) {
  const [query, setQuery] = useState('');
  const [year, setYear] = useState('');
  const [sort, setSort] = useState<SortOrder>('collection');
  const search = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const openRef = useRef(open);
  useEffect(() => {
    if (open && !openRef.current) heading.current?.focus({ preventScroll: true });
    openRef.current = open;
  }, [open]);
  useEffect(() => {
    if (open && searchRequest) search.current?.focus();
  }, [open, searchRequest]);
  const filter = query.toLowerCase().trim();
  const available = PRINTS.filter(print => catalog.products[print.id]?.active);
  const featured = available.find(print => print.id === 3) ?? available[0];
  const prints = available.filter(item => (!savedOnly || saved.includes(item.id)) && (!year || String(item.year) === year)
    && `${item.title} ${item.artist} ${item.description}`.toLowerCase().includes(filter));
  const price = (id: number) => catalog.products[id].price;
  if (sort === 'low') prints.sort((a, b) => price(a.id) - price(b.id));
  if (sort === 'high') prints.sort((a, b) => price(b.id) - price(a.id));
  if (sort === 'recent') prints.sort((a, b) => b.year - a.year || a.title.localeCompare(b.title));

  function selectPrint(event: MouseEvent<HTMLAnchorElement>, id: number) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const rect = (event.currentTarget.querySelector('.card-thumb') ?? event.currentTarget).getBoundingClientRect();
    onSelectPrint(id, { left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }

  return (
    <section id="list" className={`list-overlay${open ? ' is-open' : ''}`} aria-hidden={!open} inert={!open} data-testid="list-view">
      <div className="catalog-content">
        {savedOnly ? (
          <div className="saved-heading">
            <h1 ref={heading} tabIndex={-1} className="list-heading">Saved prints</h1>
            <button className="store-text-button" onClick={() => { setQuery(''); setYear(''); onShowAll(); }}>Browse all prints</button>
          </div>
        ) : (
          <div className={`catalog-hero${featured ? '' : ' catalog-hero--plain'}`}>
            <div className="catalog-hero-copy">
              <h1 ref={heading} tabIndex={-1} className="list-heading">The <span>Silk</span> Room</h1>
              <p>Couture gouache prints, made to order.</p>
              {canViewRoom && <a className="catalog-hero-link" href="/" onClick={event => {
                if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                onGallery();
              }}>Walk through the gallery <span aria-hidden="true">↗</span></a>}
            </div>
            {featured && <a className="catalog-feature" href={`/prints/${printSlug(featured.id)}`}
              onClick={event => selectPrint(event, featured.id)}>
              <div className="catalog-feature-mat"><CropThumbnail printIndex={featured.id} className="card-thumb" /></div>
              <span>{featured.title} <span aria-hidden="true">↗</span></span>
            </a>}
          </div>
        )}
        <div className="catalog-tools">
          <label className="catalog-search"><span className="sr-only">Search prints and artists</span>
            <input ref={search} type="search" placeholder="Search prints or artists" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <label><span className="sr-only">Artwork year</span>
            <select value={year} onChange={event => setYear(event.target.value)}>
              <option value="">All years</option>
              {years.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label><span className="sr-only">Sort prints</span>
            <select value={sort} onChange={event => setSort(event.target.value as SortOrder)}>
              <option value="collection">Collection order</option>
              <option value="low">Price low to high</option>
              <option value="high">Price high to low</option>
              <option value="recent">Newest artwork</option>
            </select>
          </label>
          <span className="catalog-count" aria-live="polite">{prints.length} {prints.length === 1 ? 'print' : 'prints'}</span>
        </div>
        {prints.length === 0 && <div className="catalog-empty">
          <p>{savedOnly && saved.length === 0 ? 'Bookmark a print to see it here.' : 'No prints match your filters.'}</p>
          {(filter || year) && <button className="store-text-button" onClick={() => { setQuery(''); setYear(''); }}>Clear filters</button>}
        </div>}
        <div className="list-grid">
          {prints.map(item => (
            <a key={item.id} href={`/prints/${printSlug(item.id)}`} className="print-card" data-swatch={item.id % 3} onClick={event => selectPrint(event, item.id)}>
              <div className="card-mat"><CropThumbnail printIndex={item.id} className="card-thumb" /></div>
              <div className="card-title">{item.title}</div>
              <div className="card-artist">{item.artist}</div>
              <div className="card-price">From {formatMoney(price(item.id), catalog.currency)}</div>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
