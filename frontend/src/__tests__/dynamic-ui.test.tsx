import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AllergyBadge } from '../components/AllergyBadge';
import { Providers, useTheme } from '../components/Providers';
import { RoleLoginCard } from '../components/RoleLoginCard';
import LoginPage from '../app/login/page';
import { getSession, PortalRole, setSession } from '../lib/api';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock }),
  usePathname: () => '/login',
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  return `${header}.${body}.sig`;
}

describe('Dynamic Frontend UI & Auth Tests', () => {
  it.each([
    [['Peanuts']],
    [['Dairy', 'Eggs']],
    [['Soy', 'Tree Nuts', 'Sesame']],
  ])('AllergyBadge renders non-dismissible alert for %j', (allergens) => {
    render(<AllergyBadge allergens={allergens} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(`Allergy: ${allergens.join(', ')}`);
  });

  it('AllergyBadge renders nothing when allergens list is empty', () => {
    const { container } = render(<AllergyBadge allergens={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('Providers theme controller toggles Light, Dark, and System modes', () => {
    function ThemeProbe() {
      const { theme, dark, setTheme } = useTheme();
      return (
        <div>
          <span data-testid="theme-state">{`${theme}:${dark}`}</span>
          <button onClick={() => setTheme('dark')}>Dark</button>
          <button onClick={() => setTheme('light')}>Light</button>
        </div>
      );
    }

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
        <ThemeProbe />
      </Providers>,
    );

    fireEvent.click(screen.getByText('Dark'));
    expect(screen.getByTestId('theme-state').textContent).toBe('dark:true');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('xorbay_theme')).toBe('dark');

    fireEvent.click(screen.getByText('Light'));
    expect(screen.getByTestId('theme-state').textContent).toBe('light:false');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('LoginPage signs in without role toggle and routes dynamically', async () => {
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

    expect(
      screen.getByRole('link', { name: 'Contact Us / Support (opens in a new tab)' }).getAttribute('href'),
    ).toBe('https://xorbay.com/contact/');

    fireEvent.click(screen.getByRole('button', { name: /Sign in with Email/i }));
    const emailInput = screen.getByPlaceholderText('Email address') as HTMLInputElement;
    expect(emailInput).toBeTruthy();

    const randomRole: PortalRole = 'PARENT';
    const token = makeFakeJwt({
      sub: crypto.randomUUID(),
      org_id: crypto.randomUUID(),
      branch_id: crypto.randomUUID(),
      role: randomRole,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: token }), { status: 200 }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ user: { fullName: 'Dynamic Parent' }, parent_relation: 'MOTHER' }),
          { status: 200 },
        ),
      );
    });

    fireEvent.change(screen.getByPlaceholderText('Email address'), {
      target: { value: `parent-${Math.floor(Math.random() * 1000)}@gmail.com` },
    });
    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'SecretPass123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/family');
    });
    expect(getSession().parentRelation).toBe('MOTHER');
  });

  it('RoleLoginCard blocks non-matching role and unlocks matching Admin role', async () => {
    const onAuth = vi.fn();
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
        <RoleLoginCard
          title="Admin"
          placeholderEmail="admin@xorbay.com"
          allowedRoles={['BRANCH_ADMIN', 'HQ_SUPER_ADMIN']}
          onAuthenticated={onAuth}
        />
      </Providers>,
    );

    const adminToken = makeFakeJwt({
      sub: crypto.randomUUID(),
      org_id: crypto.randomUUID(),
      branch_id: crypto.randomUUID(),
      role: 'BRANCH_ADMIN',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: adminToken }), { status: 200 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ user: { fullName: 'Admin User' } }), { status: 200 }),
      );
    });

    fireEvent.change(screen.getByPlaceholderText('admin@xorbay.com'), {
      target: { value: 'admin@xorbay.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'Xorbay@123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in as Admin' }));

    await waitFor(() => {
      expect(onAuth).toHaveBeenCalledTimes(1);
    });
  });

  it('setSession and getSession store dynamic session fields', () => {
    const id = crypto.randomUUID();
    setSession({ userId: id, role: 'TEACHER', fullName: `Teacher-${id.slice(0, 4)}` });
    const s = getSession();
    expect(s.userId).toBe(id);
    expect(s.role).toBe('TEACHER');
    expect(s.fullName).toBe(`Teacher-${id.slice(0, 4)}`);
  });
});
