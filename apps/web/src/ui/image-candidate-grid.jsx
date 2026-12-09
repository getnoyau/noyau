// SPDX-License-Identifier: AGPL-3.0-only
// Images found in a project, searchable and paged on scroll: the project logo picker and the playbook avatar picker.
// load(offset, search) -> { images: [{ path, name, relativePath }], hasMore }; srcOf(image) -> URL; valueFor(image) -> what is selected.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { ProjectImage } from "../app/project-icons.jsx";

const PAGE_GAP_PX = 60;

export function ImageCandidateGrid({ load, srcOf, valueFor = (image) => image.path, selected = null, onSelect }) {
  const [images, setImages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const latest = useRef(0);

  const fetchPage = useCallback(async (offset, query, reset) => {
    const ticket = ++latest.current;
    setIsLoading(true);
    try {
      const reply = await load(offset, query);
      if (ticket !== latest.current) return;
      setImages((current) => (reset ? reply.images || [] : [...current, ...(reply.images || [])]));
      setHasMore(Boolean(reply.hasMore));
    } catch {
      if (ticket === latest.current && reset) setImages([]);
    } finally {
      if (ticket === latest.current) setIsLoading(false);
    }
  }, [load]);

  useEffect(() => { fetchPage(0, "", true); }, [fetchPage]);

  function onScroll(event) {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < PAGE_GAP_PX && hasMore && !isLoading) fetchPage(images.length, search, false);
  }

  return (
    <div className="project-logo-browser">
      <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); fetchPage(0, event.target.value, true); }}
        placeholder={tr("projects.filterProjectImages")} aria-label={tr("projects.filterProjectImages")} className="project-logo-search-input" />
      <div className="project-logo-grid" onScroll={onScroll}>
        {images.map((image) => {
          const isSelected = selected === valueFor(image);
          return (
            <button key={image.path} type="button" className={`project-logo-thumb-btn ${isSelected ? "selected" : ""}`} onClick={() => onSelect(valueFor(image), image)}
              title={`${image.relativePath} (${image.name})`} aria-pressed={isSelected}>
              <ProjectImage src={srcOf(image)} alt={image.name} loading="lazy" />
              <span className="project-logo-thumb-label">{image.name}</span>
              {isSelected && <span className="project-logo-thumb-check" aria-hidden="true">✓</span>}
            </button>
          );
        })}
        {isLoading && <div className="project-logo-loading-more">{tr("projects.loadingImages")}</div>}
        {!isLoading && images.length === 0 && <div className="project-logo-empty-hint">{tr("projects.noImagesFoundProject")}</div>}
      </div>
      {hasMore && !isLoading && <p className="form-hint project-logo-more-hint">{tr("projects.scrollDownLoadMoreImages")}</p>}
    </div>
  );
}
