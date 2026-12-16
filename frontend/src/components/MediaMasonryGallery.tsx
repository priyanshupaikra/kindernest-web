'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface MediaGalleryItem {
  id: string;
  photoUrl?: string | null;
  videoUrl?: string | null;
  caption?: string;
  author?: string;
  audience?: string;
  dateLabel?: string;
}

interface MediaMasonryGalleryProps {
  items: MediaGalleryItem[];
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
  searchQuery?: string;
  onUploadClick?: () => void;
  forcedFilter?: 'PHOTOS' | 'VIDEOS';
  hideHeader?: boolean;
}

export function MediaMasonryGallery({
  items,
  title = 'Photos & Videos',
  subtitle,
  emptyMessage = 'No photos or videos shared yet.',
  searchQuery = '',
  onUploadClick,
  forcedFilter,
  hideHeader = false,
}: MediaMasonryGalleryProps) {
  const [filter, setFilter] = useState<'ALL' | 'PHOTOS' | 'VIDEOS'>('ALL');
  const activeFilter = forcedFilter ?? filter;
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [activeKind, setActiveKind] = useState<'PHOTO' | 'VIDEO'>('PHOTO');
  const [shareToast, setShareToast] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const mobileVideoRefs = useRef<Array<HTMLDivElement | null>>([]);

  const showShareNotice = (msg: string) => {
    setShareToast(msg);
    setTimeout(() => setShareToast((prev) => (prev === msg ? null : prev)), 2500);
  };

  const handleDownloadMedia = async (item: MediaGalleryItem) => {
    const url = item.videoUrl || item.photoUrl;
    if (!url) return;
    const ext = item.videoUrl ? 'mp4' : 'jpg';
    const baseName = (item.caption || 'kindernest-media')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40);
    const filename = `${baseName || 'kindernest-media'}.${ext}`;
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleShareMedia = async (item: MediaGalleryItem) => {
    const url = item.videoUrl || item.photoUrl;
    if (!url) return;
    const title = item.caption || 'Classroom Moment';
    const ext = item.videoUrl ? 'mp4' : 'jpg';
    const filename = `kindernest-${item.id.slice(0, 8)}.${ext}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        try {
          const res = await fetch(url);
          const blob = await res.blob();
          const file = new File([blob], filename, {
            type: blob.type || (item.videoUrl ? 'video/mp4' : 'image/jpeg'),
          });
          if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({ title, text: title, files: [file] });
            return;
          }
        } catch {
          // Fall back to URL sharing if file fetch fails
        }
        await navigator.share({ title, text: title, url });
        return;
      }
      await navigator.clipboard?.writeText(url);
      showShareNotice('Link copied to share!');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      try {
        await navigator.clipboard?.writeText(url);
        showShareNotice('Link copied to share!');
      } catch {
        showShareNotice('Unable to share right now.');
      }
    }
  };

  const filteredPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!item.photoUrl) return false;
      if (!q) return true;
      return (
        (item.caption ?? '').toLowerCase().includes(q) ||
        (item.author ?? '').toLowerCase().includes(q) ||
        (item.audience ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!item.videoUrl) return false;
      if (!q) return true;
      return (
        (item.caption ?? '').toLowerCase().includes(q) ||
        (item.author ?? '').toLowerCase().includes(q) ||
        (item.audience ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery]);

  const photoCount = filteredPhotos.length;
  const videoCount = filteredVideos.length;
  const totalCount = photoCount + videoCount;

  const activeList = activeKind === 'VIDEO' ? filteredVideos : filteredPhotos;
  const activeItem =
    activeIndex !== null && activeIndex >= 0 && activeIndex < activeList.length
      ? activeList[activeIndex]
      : null;

  const goPrev = () => {
    if (activeList.length <= 1 || activeIndex === null) return;
    setActiveIndex((activeIndex - 1 + activeList.length) % activeList.length);
  };

  const goNext = () => {
    if (activeList.length <= 1 || activeIndex === null) return;
    setActiveIndex((activeIndex + 1) % activeList.length);
  };

  useEffect(() => {
    if (activeIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveIndex(null);
      else if (e.key === 'ArrowLeft') {
        if (activeList.length > 1) {
          setActiveIndex((prev) =>
            prev === null ? null : (prev - 1 + activeList.length) % activeList.length,
          );
        }
      } else if (e.key === 'ArrowRight') {
        if (activeList.length > 1) {
          setActiveIndex((prev) => (prev === null ? null : (prev + 1) % activeList.length));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, activeList.length]);

  useEffect(() => {
    if (activeKind === 'VIDEO' && activeIndex !== null) {
      const target = mobileVideoRefs.current[activeIndex];
      target?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [activeKind, activeIndex]);

  const openMediaItem = (kind: 'PHOTO' | 'VIDEO', index: number) => {
    setActiveKind(kind);
    setActiveIndex(index);
  };

  const renderMasonryGrid = (list: MediaGalleryItem[], kind: 'PHOTO' | 'VIDEO') => (
    <div className="columns-2 gap-4 sm:columns-3 lg:columns-4 xl:columns-5">
      {list.map((item, idx) => {
        const isVideo = Boolean(item.videoUrl);
        return (
          <div key={`${isVideo ? 'v' : 'p'}-${item.id}`} className="group mb-4 break-inside-avoid">
            <button
              type="button"
              onClick={() => openMediaItem(kind, idx)}
              className="relative block w-full overflow-hidden rounded-2xl bg-gemini-surfaceAlt text-left shadow-sm transition hover:shadow-md"
            >
              {isVideo ? (
                <>
                  <video
                    src={item.videoUrl!}
                    muted
                    playsInline
                    preload="metadata"
                    className="h-auto w-full object-cover"
                  />
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-sm">
                    <Icon name="play_arrow" size={13} filled />
                    <span>Video</span>
                  </span>
                </>
              ) : (
                <img
                  loading="lazy"
                  src={item.photoUrl!}
                  alt={item.caption || 'Classroom photo'}
                  className="h-auto w-full object-cover transition duration-200 group-hover:brightness-95"
                />
              )}
              {item.audience && (
                <span className="absolute bottom-2 left-2 rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] font-medium text-white opacity-0 backdrop-blur-sm transition group-hover:opacity-100">
                  {item.audience}
                </span>
              )}
            </button>

            <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
              <div className="min-w-0 flex-1">
                {item.caption && (
                  <div className="truncate text-xs font-medium text-gemini-text">
                    {item.caption}
                  </div>
                )}
                {(item.author || item.dateLabel) && (
                  <div className="truncate text-[10px] text-gemini-muted">
                    {[item.author, item.dateLabel].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => openMediaItem(kind, idx)}
                aria-label="View media details"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gemini-muted transition hover:bg-gemini-hover hover:text-gemini-text"
              >
                <Icon name="more_horiz" size={16} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-5">
      {!hideHeader && (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="google-sans-flex text-2xl font-normal text-gemini-text">{title}</h1>
          {subtitle && <p className="text-xs text-gemini-muted">{subtitle}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'ALL', label: `All (${totalCount})`, icon: 'photo_library' },
                { id: 'PHOTOS', label: `Photos (${photoCount})`, icon: 'photo_camera' },
                { id: 'VIDEOS', label: `Videos (${videoCount})`, icon: 'videocam' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeFilter === pill.id
                    ? 'bg-gemini-pill text-white shadow-sm'
                    : 'border border-gemini-border bg-gemini-surface text-gemini-muted hover:bg-gemini-hover hover:text-gemini-text'
                }`}
              >
                <Icon name={pill.icon} size={15} />
                <span>{pill.label}</span>
              </button>
            ))}
          </div>

          {onUploadClick && (
            <button
              type="button"
              onClick={onUploadClick}
              className="bg-gemini-pill inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              <Icon name="add_a_photo" size={16} />
              <span>Upload</span>
            </button>
          )}
        </div>
      </div>
      )}

      {activeFilter === 'PHOTOS' ? (
        filteredPhotos.length === 0 ? (
          <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-10 text-center text-sm text-gemini-muted">
            <Icon name="photo_camera" size={32} className="mx-auto mb-2 opacity-60" />
            <div>No photos shared yet.</div>
          </div>
        ) : (
          renderMasonryGrid(filteredPhotos, 'PHOTO')
        )
      ) : activeFilter === 'VIDEOS' ? (
        filteredVideos.length === 0 ? (
          <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-10 text-center text-sm text-gemini-muted">
            <Icon name="videocam" size={32} className="mx-auto mb-2 opacity-60" />
            <div>No videos shared yet.</div>
          </div>
        ) : (
          renderMasonryGrid(filteredVideos, 'VIDEO')
        )
      ) : totalCount === 0 ? (
        <div className="rounded-3xl border border-gemini-border bg-gemini-surfaceAlt p-10 text-center text-sm text-gemini-muted">
          <Icon name="photo_library" size={32} className="mx-auto mb-2 opacity-60" />
          <div>{emptyMessage}</div>
        </div>
      ) : (
        <div className="space-y-6">
          {filteredPhotos.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-gemini-text">
                <Icon name="photo_camera" size={17} className="text-gemini-primary" />
                <span>Photos ({filteredPhotos.length})</span>
              </div>
              {renderMasonryGrid(filteredPhotos, 'PHOTO')}
            </div>
          )}
          {filteredVideos.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-gemini-text">
                <Icon name="videocam" size={17} className="text-gemini-primary" />
                <span>Videos ({filteredVideos.length})</span>
              </div>
              {renderMasonryGrid(filteredVideos, 'VIDEO')}
            </div>
          )}
        </div>
      )}

      {activeItem && activeIndex !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-2 backdrop-blur-sm sm:p-4"
          onClick={() => setActiveIndex(null)}
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={(e) => {
            const start = touchStartRef.current;
            const t = e.changedTouches[0];
            touchStartRef.current = null;
            if (!start || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
              if (dx < 0) goNext();
              else goPrev();
            }
          }}
        >
          {/* Mobile Vertical Snap-Scroll Video Feed (Reels-style) */}
          {activeKind === 'VIDEO' ? (
            <div
              className="relative h-[88vh] w-full max-w-md snap-y snap-mandatory overflow-y-auto rounded-3xl bg-black sm:hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Close media preview"
                className="fixed right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white"
              >
                <Icon name="close" size={18} />
              </button>
              {filteredVideos.map((vid, idx) => (
                <div
                  key={`mobile-vid-${vid.id}`}
                  ref={(el) => {
                    mobileVideoRefs.current[idx] = el;
                  }}
                  className="relative flex h-[88vh] w-full snap-start flex-col justify-center bg-black"
                >
                  <video
                    src={vid.videoUrl!}
                    controls
                    playsInline
                    autoPlay={idx === activeIndex}
                    className="max-h-[76vh] w-full object-contain"
                  />
                  <div className="px-4 py-3 text-xs text-white/90">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{vid.caption || 'Classroom Video'}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDownloadMedia(vid)}
                          aria-label="Download video"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
                        >
                          <Icon name="download" size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareMedia(vid)}
                          aria-label="Share video"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
                        >
                          <Icon name="share" size={16} />
                        </button>
                        <span className="font-mono text-[10px] text-white/70">
                          {idx + 1} / {filteredVideos.length}
                        </span>
                      </div>
                    </div>
                    {(vid.author || vid.dateLabel) && (
                      <div className="mt-0.5 text-[11px] text-white/70">
                        {[vid.author, vid.dateLabel].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* Desktop / Tablet Lightbox (and Mobile Photo Lightbox) with <- / -> arrows */}
          <div
            className={`relative max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-gemini-elevated shadow-2xl ${
              activeKind === 'VIDEO' ? 'hidden sm:flex' : 'flex'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
              {activeList.length > 1 && (
                <span className="rounded-full bg-black/65 px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                  {activeIndex + 1} / {activeList.length}
                </span>
              )}
            </div>

            <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
              {shareToast && (
                <span className="rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white shadow">
                  {shareToast}
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleDownloadMedia(activeItem)}
                aria-label="Download media"
                title="Download"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white transition hover:bg-black"
              >
                <Icon name="download" size={18} />
              </button>
              <button
                type="button"
                onClick={() => void handleShareMedia(activeItem)}
                aria-label="Share media"
                title="Share"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white transition hover:bg-black"
              >
                <Icon name="share" size={18} />
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Close media preview"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white transition hover:bg-black"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="relative flex items-center justify-center bg-black">
              {activeList.length > 1 && (
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous item"
                  className="absolute left-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black"
                >
                  <Icon name="chevron_left" size={24} />
                </button>
              )}

              {activeItem.videoUrl ? (
                <video
                  key={activeItem.id}
                  src={activeItem.videoUrl}
                  controls
                  autoPlay
                  className="max-h-[72vh] w-full object-contain"
                />
              ) : (
                <img
                  src={activeItem.photoUrl!}
                  alt={activeItem.caption || 'Classroom photo'}
                  className="max-h-[72vh] w-auto object-contain"
                />
              )}

              {activeList.length > 1 && (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next item"
                  className="absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black"
                >
                  <Icon name="chevron_right" size={24} />
                </button>
              )}
            </div>

            {(activeItem.caption || activeItem.author || activeItem.audience || activeItem.dateLabel) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gemini-border px-5 py-3.5 text-xs">
                <div className="min-w-0">
                  {activeItem.caption && (
                    <div className="font-semibold text-gemini-text">{activeItem.caption}</div>
                  )}
                  <div className="mt-0.5 text-gemini-muted">
                    {[activeItem.author, activeItem.dateLabel].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {activeItem.audience && (
                  <span className="rounded-full bg-gemini-surface px-3 py-1 text-[11px] font-medium text-gemini-text">
                    {activeItem.audience}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
