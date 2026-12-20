import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../app/login/page';
import { BroadcastComposer } from '../components/BroadcastComposer';
import { Providers } from '../components/Providers';
import { StaffChatInbox } from '../components/StaffChatInbox';
import { apiFetch, uploadMediaFile } from '../lib/api';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/login',
}));

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('Platform Frontend General Tests', () => {
  it('apiFetch omits Content-Type when body is undefined and sets it when body is present', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/admin/students/1/generate-credentials', { method: 'POST' });
    const firstHeaders = fetchMock.mock.calls[0][1].headers as Headers;
    expect(firstHeaders.has('Content-Type')).toBe(false);

    await apiFetch('/admin/students', {
      method: 'POST',
      body: JSON.stringify({ first_name: 'Aarav' }),
    });
    const secondHeaders = fetchMock.mock.calls[1][1].headers as Headers;
    expect(secondHeaders.get('Content-Type')).toBe('application/json');
  });

  it.each([
    ['PHOTO' as const, 'image/png', 'photo.png'],
    ['VIDEO' as const, 'video/mp4', 'clip.mp4'],
  ])('uploadMediaFile runs 3-step upload-url -> PUT -> complete flow for %s', async (kind, mime, name) => {
    const mediaId = `m-${Math.floor(Math.random() * 10000)}`;
    const putUrl = `https://r2.test/put-${mediaId}`;
    const getUrl = `https://r2.test/get-${mediaId}`;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          media_id: mediaId,
          upload_url: putUrl,
          expires_in_seconds: 900,
        }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({
          media_id: mediaId,
          status: 'READY',
          signed_url: getUrl,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const file = new File(['payload'], name, { type: mime });
    const res = await uploadMediaFile(file, kind, 'TEACHER');

    expect(res).toEqual({ media_id: mediaId, signed_url: getUrl });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe(putUrl);
    expect(fetchMock.mock.calls[1][1].method).toBe('PUT');
  });

  it('uploadMediaFile rejects PDFs and falls back to backend proxy on CORS error', async () => {
    const pdfFile = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    await expect(uploadMediaFile(pdfFile, 'PHOTO', 'TEACHER')).rejects.toThrow(
      /Only image and video files are allowed/i,
    );

    const mediaId = `m-proxy-${Math.floor(Math.random() * 1000)}`;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          media_id: mediaId,
          upload_url: 'https://r2.test/cors-blocked',
          expires_in_seconds: 900,
        }),
      })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          media_id: mediaId,
          status: 'READY',
          signed_url: `https://r2.test/get-${mediaId}`,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const imgFile = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
    const res = await uploadMediaFile(imgFile, 'PHOTO', 'TEACHER');
    expect(res.media_id).toBe(mediaId);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2][0])).toContain(`/media/${mediaId}/upload`);
  });

  it('LoginPage toggles password visibility with the eye button', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    render(
      <Providers>
        <LoginPage />
      </Providers>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Sign in with Email/i }));
    const passwordInput = screen.getByPlaceholderText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput.type).toBe('text');

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput.type).toBe('password');
  });

  it('BroadcastComposer excludes Students audience and renders history with Reschedule/Cancel', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        broadcasts: [
          {
            id: 'bc-1',
            mode: 'GROUP',
            title: 'Holiday Notice',
            body: 'Tomorrow is holiday',
            audiences: ['TEACHER'],
            created_at: new Date().toISOString(),
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BroadcastComposer roleScope="SUPER_ADMIN" />);

    expect(screen.getAllByText('School Admins').length).toBeGreaterThan(0);
    expect(screen.getByText('Teachers')).toBeTruthy();
    expect(screen.getByText('Parents / Guardians')).toBeTruthy();
    expect(screen.queryByText('Students')).toBeNull();

    await waitFor(() => {
      expect(screen.getByText('Holiday Notice')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Reschedule' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('StaffChatInbox filters threads by searchQuery', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/messages/threads/') && url.endsWith('/messages')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ messages: [] }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          threads: [
            { id: 't-1', kind: 'TEACHER', student_name: 'Aanya Wilson', room_name: 'Junior Champs', messages: [] },
            { id: 't-2', kind: 'TEACHER', student_name: 'Kian Thomas', room_name: 'Playful Stars', messages: [] },
          ],
        }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = renderWithQuery(<StaffChatInbox mode="TEACHER" searchQuery="kian" />);

    await waitFor(() => {
      expect(screen.getAllByText(/Kian Thomas/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/Aanya Wilson/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh messages' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh chats' })).toBeNull();

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StaffChatInbox mode="TEACHER" searchQuery="zzz-missing" />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('No chats matching "zzz-missing".')).toBeTruthy();
    });
  });
});
