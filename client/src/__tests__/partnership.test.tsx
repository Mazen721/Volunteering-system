import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import App from '../App';
import { setStoredToken } from '../api/client';
import { AR } from '../constants/ar';
import type { AuthUser, PartnershipRequestDTO, PartnershipSubmitPayload } from '../types';

const API_BASE = 'http://localhost:5000/api';

function buildUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'admin-user',
    email: 'admin@mnu.edu.eg',
    fullName: 'مسؤول النظام',
    role: 'admin',
    status: 'active',
    faculty: null,
    volunteer: null,
    interests: [],
    registration: null,
    rejectionReason: null,
    lastLoginAt: null,
    photoUrl: null,
    avatarSrc: null,
    avatarThumbSrc: null,
    hasPhoto: false,
    photoVersion: 0,
    photoRemovedNoticeAt: null,
    ...overrides,
  };
}

function buildRequest(overrides: Partial<PartnershipRequestDTO> = {}): PartnershipRequestDTO {
  return {
    _id: 'req-1',
    orgName: 'جمعية نور الخير الخيرية',
    orgType: 'charity',
    contactName: 'محمد السيد حسن',
    phone: '01001234567',
    email: 'info@nour-elkheir.org',
    activityTitle: 'قافلة طبية شاملة لقرى الدقهلية',
    activityDescription:
      'قافلة طبية مجانية تستهدف قرى مركز ميت غمر، تشمل كشف باطنة وأطفال وقياس ضغط وسكر وتوعية صحية.',
    location: 'قرى مركز ميت غمر — محافظة الدقهلية',
    proposedDate: '2027-01-15T22:00:00.000Z',
    volunteersNeeded: 40,
    supportTypes: ['volunteers', 'logistics'],
    notes: 'يفضل أن يكون المتطوعون من طلاب الكليات الطبية إن أمكن.',
    status: 'new',
    internalNotes: '',
    convertedOpportunityId: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  };
}

let activeUser: AuthUser | null = null;
let requestsList: PartnershipRequestDTO[] = [];
let detailRequest: PartnershipRequestDTO | null = null;
let lastSubmitPayload: PartnershipSubmitPayload | null = null;
let lastPatchPayload: Record<string, unknown> | null = null;
let submitFailure: { status: number; message: string } | null = null;
let convertCalls = 0;

const mswServer = setupServer(
  http.get(`${API_BASE}/auth/me`, () => {
    if (!activeUser) {
      return HttpResponse.json({ message: 'جلسة الدخول غير صالحة أو منتهية' }, { status: 401 });
    }
    return HttpResponse.json({ user: activeUser });
  }),
  http.get(`${API_BASE}/auth/demo-login`, () => {
    return HttpResponse.json({ enabled: false });
  }),
  http.get(`${API_BASE}/registrations`, () => {
    return HttpResponse.json({ registrations: [], total: 0 });
  }),
  http.get(`${API_BASE}/notifications`, () => {
    return HttpResponse.json({ notifications: [], unreadCount: 0 });
  }),
  http.post(`${API_BASE}/partnership-requests`, async ({ request }) => {
    if (submitFailure) {
      return HttpResponse.json({ message: submitFailure.message }, { status: submitFailure.status });
    }
    lastSubmitPayload = (await request.json()) as PartnershipSubmitPayload;
    return HttpResponse.json({ message: 'تم استلام طلبك بنجاح' }, { status: 201 });
  }),
  http.get(`${API_BASE}/partnership-requests`, ({ request }) => {
    const status = new URL(request.url).searchParams.get('status');
    const filtered = status
      ? requestsList.filter((entry) => entry.status === status)
      : requestsList;
    return HttpResponse.json({ requests: filtered, total: filtered.length });
  }),
  http.get(`${API_BASE}/partnership-requests/:id`, () => {
    if (!detailRequest) {
      return HttpResponse.json({ message: 'طلب الشراكة غير موجود' }, { status: 404 });
    }
    return HttpResponse.json({ request: detailRequest });
  }),
  http.patch(`${API_BASE}/partnership-requests/:id`, async ({ request }) => {
    lastPatchPayload = (await request.json()) as Record<string, unknown>;
    if (detailRequest) {
      detailRequest = {
        ...detailRequest,
        status: (lastPatchPayload.status as PartnershipRequestDTO['status']) ?? detailRequest.status,
        internalNotes:
          (lastPatchPayload.internalNotes as string) ?? detailRequest.internalNotes,
      };
    }
    return HttpResponse.json({ request: detailRequest });
  }),
  http.post(`${API_BASE}/partnership-requests/:id/convert`, () => {
    convertCalls += 1;
    if (detailRequest) {
      detailRequest = {
        ...detailRequest,
        status: 'accepted',
        convertedOpportunityId: 'opp-draft-1',
      };
    }
    return HttpResponse.json(
      { request: detailRequest, opportunityId: 'opp-draft-1' },
      { status: 201 }
    );
  })
);

function renderAppAt(route: string, user: AuthUser | null) {
  activeUser = user;
  if (user) {
    setStoredToken('partnership-test-token');
  }
  window.history.pushState({}, '', route);
  return render(<App />);
}

beforeAll(() => {
  mswServer.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  mswServer.resetHandlers();
  localStorage.clear();
  activeUser = null;
  requestsList = [];
  detailRequest = null;
  lastSubmitPayload = null;
  lastPatchPayload = null;
  submitFailure = null;
  convertCalls = 0;
  window.history.pushState({}, '', '/');
});

afterAll(() => {
  mswServer.close();
});

describe('Partnership requests («طلبات الشراكة»)', () => {
  it('login_page_shows_the_external_block_linking_to_the_form', async () => {
    renderAppAt('/login', null);

    expect(await screen.findByText(AR.partnership.externalTitle)).toBeInTheDocument();
    expect(screen.getByText(AR.partnership.externalText)).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: new RegExp(AR.partnership.externalCta) });
    expect(cta).toHaveAttribute('href', '/partnership-request');
  });

  it('public_form_validates_then_submits_and_shows_the_success_state', async () => {
    const user = userEvent.setup();
    renderAppAt('/partnership-request', null);

    expect(await screen.findByText(AR.partnership.formTitle)).toBeInTheDocument();

    // Empty submit surfaces the client validation messages and sends nothing.
    await user.click(screen.getByRole('button', { name: new RegExp(AR.partnership.submit) }));
    expect(
      await screen.findByText(AR.partnership.validation.orgNameRequired)
    ).toBeInTheDocument();
    expect(screen.getByText(AR.partnership.validation.phoneRequired)).toBeInTheDocument();
    expect(screen.getByText(AR.partnership.validation.supportTypesRequired)).toBeInTheDocument();
    expect(lastSubmitPayload).toBeNull();

    await user.type(screen.getByLabelText(/اسم الجهة/), 'جمعية نور الخير الخيرية');
    await user.type(screen.getByLabelText(/اسم المسؤول/), 'محمد السيد حسن');
    await user.type(screen.getByLabelText(/رقم الموبايل/), '01001234567');
    await user.type(screen.getByLabelText(/عنوان النشاط التطوعي/), 'قافلة طبية شاملة لقرى الدقهلية');
    await user.type(
      screen.getByLabelText(/وصف النشاط/),
      'قافلة طبية مجانية تستهدف قرى مركز ميت غمر وتشمل كشف باطنة وأطفال وتوعية صحية.'
    );
    await user.type(screen.getByLabelText(/مكان النشاط/), 'قرى مركز ميت غمر — محافظة الدقهلية');
    fireEvent.change(screen.getByLabelText(/التاريخ المقترح/), {
      target: { value: '2027-01-15' },
    });
    fireEvent.change(screen.getByLabelText(/عدد المتطوعين المطلوب/), {
      target: { value: '40' },
    });
    await user.click(
      screen.getByRole('button', { name: AR.partnership.supportTypeLabels.volunteers })
    );

    await user.click(screen.getByRole('button', { name: new RegExp(AR.partnership.submit) }));

    expect(await screen.findByText(AR.partnership.successTitle)).toBeInTheDocument();
    expect(screen.getByText(AR.partnership.successText)).toBeInTheDocument();
    expect(lastSubmitPayload).toMatchObject({
      orgName: 'جمعية نور الخير الخيرية',
      orgType: 'charity',
      contactName: 'محمد السيد حسن',
      phone: '01001234567',
      activityTitle: 'قافلة طبية شاملة لقرى الدقهلية',
      proposedDate: '2027-01-15',
      volunteersNeeded: 40,
      supportTypes: ['volunteers'],
      website: '',
    });
  });

  it('public_form_surfaces_server_errors', async () => {
    const user = userEvent.setup();
    submitFailure = { status: 429, message: 'تم تجاوز الحد المسموح به لطلبات الشراكة' };
    renderAppAt('/partnership-request', null);

    await screen.findByText(AR.partnership.formTitle);
    await user.type(screen.getByLabelText(/اسم الجهة/), 'جمعية نور الخير الخيرية');
    await user.type(screen.getByLabelText(/اسم المسؤول/), 'محمد السيد حسن');
    await user.type(screen.getByLabelText(/رقم الموبايل/), '01001234567');
    await user.type(screen.getByLabelText(/عنوان النشاط التطوعي/), 'قافلة طبية شاملة');
    await user.type(
      screen.getByLabelText(/وصف النشاط/),
      'قافلة طبية مجانية تستهدف قرى مركز ميت غمر وتشمل كشف باطنة وأطفال وتوعية صحية.'
    );
    await user.type(screen.getByLabelText(/مكان النشاط/), 'قرى مركز ميت غمر');
    fireEvent.change(screen.getByLabelText(/التاريخ المقترح/), {
      target: { value: '2027-01-15' },
    });
    await user.click(
      screen.getByRole('button', { name: AR.partnership.supportTypeLabels.adoption })
    );
    await user.click(screen.getByRole('button', { name: new RegExp(AR.partnership.submit) }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'تم تجاوز الحد المسموح به لطلبات الشراكة'
    );
    expect(screen.queryByText(AR.partnership.successTitle)).not.toBeInTheDocument();
  });

  it('admin_list_renders_requests_and_filters_by_status', async () => {
    const user = userEvent.setup();
    requestsList = [
      buildRequest(),
      buildRequest({
        _id: 'req-2',
        orgName: 'مبادرة علّم طفل',
        activityTitle: 'دروس تقوية ومحو أمية لأطفال القرى',
        status: 'accepted',
        convertedOpportunityId: 'opp-draft-1',
      }),
    ];
    renderAppAt('/partnership-requests', buildUser());

    expect(await screen.findByText('جمعية نور الخير الخيرية')).toBeInTheDocument();
    expect(screen.getByText('مبادرة علّم طفل')).toBeInTheDocument();
    // «جديد» appears twice: the status filter chip and the row's status chip.
    expect(screen.getAllByText(AR.partnership.statusLabels.new).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(AR.partnership.convertedBadge)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: AR.partnership.statusLabels.accepted })
    );
    await waitFor(() => {
      expect(screen.queryByText('جمعية نور الخير الخيرية')).not.toBeInTheDocument();
    });
    expect(screen.getByText('مبادرة علّم طفل')).toBeInTheDocument();
  });

  it('admin_detail_shows_contact_actions_and_converts_to_a_draft', async () => {
    const user = userEvent.setup();
    detailRequest = buildRequest();
    renderAppAt('/partnership-requests/req-1', buildUser());

    expect(await screen.findByText('جمعية نور الخير الخيرية')).toBeInTheDocument();
    expect(screen.getByText('محمد السيد حسن')).toBeInTheDocument();
    expect(screen.getByText('01001234567')).toBeInTheDocument();

    const whatsapp = screen.getByRole('link', { name: new RegExp(AR.partnership.whatsapp) });
    expect(whatsapp.getAttribute('href')).toContain('https://wa.me/201001234567');
    expect(decodeURIComponent(whatsapp.getAttribute('href') ?? '')).toContain(
      'جمعية نور الخير الخيرية'
    );
    expect(screen.getByRole('link', { name: new RegExp(AR.partnership.call) })).toHaveAttribute(
      'href',
      'tel:01001234567'
    );
    expect(screen.getByRole('link', { name: new RegExp(AR.partnership.emailAction) })).toHaveAttribute(
      'href',
      'mailto:info@nour-elkheir.org'
    );

    // Status + internal notes save through one PATCH.
    await user.click(
      screen.getByRole('button', { name: AR.partnership.statusLabels.contacted })
    );
    await user.type(screen.getByLabelText(/ملاحظات داخلية/), 'تم الاتصال بالمسؤول هاتفياً.');
    await user.click(screen.getByRole('button', { name: AR.common.save }));
    await waitFor(() => {
      expect(lastPatchPayload).toMatchObject({
        status: 'contacted',
        internalNotes: 'تم الاتصال بالمسؤول هاتفياً.',
      });
    });

    // Convert creates the draft and swaps the button for the draft link.
    await user.click(screen.getByRole('button', { name: new RegExp(AR.partnership.convert) }));
    const draftLink = await screen.findByRole('link', {
      name: new RegExp(AR.partnership.viewDraft),
    });
    expect(draftLink).toHaveAttribute('href', '/opportunities/manage/opp-draft-1');
    expect(convertCalls).toBe(1);
    expect(
      screen.queryByRole('button', { name: new RegExp(AR.partnership.convert) })
    ).not.toBeInTheDocument();
  });
});
