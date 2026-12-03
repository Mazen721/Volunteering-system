import { useState } from 'react';
import type { ComponentType, FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  FileText,
  Handshake,
  Mail,
  MapPin,
  Phone,
  Send,
  User,
  Users,
} from 'lucide-react';
import { extractApiErrorMessage } from '../api/client';
import { submitPartnershipRequest } from '../api/partnership';
import dorakLockup from '../assets/dorak-lockup.png';
import { AR } from '../constants/ar';
import {
  PARTNERSHIP_ORG_TYPES,
  PARTNERSHIP_SUPPORT_TYPES,
} from '../constants/enums';
import type { PartnershipOrgType, PartnershipSupportType } from '../constants/enums';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EGYPTIAN_MOBILE_PATTERN = /^01[0125]\d{8}$/;

interface PartnershipFieldErrors {
  orgName?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  activityTitle?: string;
  activityDescription?: string;
  location?: string;
  proposedDate?: string;
  volunteersNeeded?: string;
  supportTypes?: string;
}

interface FieldIconProps {
  className?: string;
}

interface TextFieldProps {
  id: string;
  label: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string;
  Icon: ComponentType<FieldIconProps>;
  type?: string;
  dir?: 'ltr' | 'rtl';
}

function FieldShell({
  id,
  label,
  required,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-bold text-slate-700">
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </label>
      {children}
      {error && <p className="text-[11px] font-bold text-rose-600">{error}</p>}
    </div>
  );
}

function TextField({
  id,
  label,
  required,
  value,
  onChange,
  placeholder,
  error,
  Icon,
  type = 'text',
  dir,
}: TextFieldProps) {
  return (
    <FieldShell id={id} label={label} required={required} error={error}>
      <div className="relative">
        <Icon className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
        <input
          id={id}
          type={type}
          dir={dir}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          className="w-full pr-10 pl-4 py-3 bg-white/80 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
        />
      </div>
    </FieldShell>
  );
}

/**
 * Public partnership form («طلب شراكة»): external organisations describe the
 * volunteer activity they want Mansoura National University to adopt or
 * join. No account is needed; submissions land on the admin review page.
 * Client validation mirrors the server schema, and the hidden `website`
 * field is the honeypot (humans never fill it).
 */
export function PartnershipRequestPage() {
  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<PartnershipOrgType>('charity');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [activityTitle, setActivityTitle] = useState('');
  const [activityDescription, setActivityDescription] = useState('');
  const [location, setLocation] = useState('');
  const [proposedDate, setProposedDate] = useState('');
  const [volunteersNeeded, setVolunteersNeeded] = useState('');
  const [supportTypes, setSupportTypes] = useState<PartnershipSupportType[]>([]);
  const [notes, setNotes] = useState('');
  const [website, setWebsite] = useState('');

  const [fieldErrors, setFieldErrors] = useState<PartnershipFieldErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  function toggleSupportType(value: PartnershipSupportType) {
    setSupportTypes((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    );
  }

  function validate(): PartnershipFieldErrors {
    const errors: PartnershipFieldErrors = {};
    if (!orgName.trim()) errors.orgName = AR.partnership.validation.orgNameRequired;
    if (!contactName.trim()) errors.contactName = AR.partnership.validation.contactNameRequired;
    if (!phone.trim()) {
      errors.phone = AR.partnership.validation.phoneRequired;
    } else if (!EGYPTIAN_MOBILE_PATTERN.test(phone.trim())) {
      errors.phone = AR.partnership.validation.phoneInvalid;
    }
    if (email.trim() && !EMAIL_PATTERN.test(email.trim())) {
      errors.email = AR.partnership.validation.emailInvalid;
    }
    if (!activityTitle.trim()) {
      errors.activityTitle = AR.partnership.validation.activityTitleRequired;
    }
    if (!activityDescription.trim()) {
      errors.activityDescription = AR.partnership.validation.activityDescriptionRequired;
    }
    if (!location.trim()) errors.location = AR.partnership.validation.locationRequired;
    if (!proposedDate) errors.proposedDate = AR.partnership.validation.proposedDateRequired;
    if (volunteersNeeded.trim()) {
      const parsed = Number(volunteersNeeded);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        errors.volunteersNeeded = AR.partnership.validation.volunteersNeededInvalid;
      }
    }
    if (supportTypes.length === 0) {
      errors.supportTypes = AR.partnership.validation.supportTypesRequired;
    }
    return errors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError('');
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setSubmitting(true);
    try {
      await submitPartnershipRequest({
        orgName: orgName.trim(),
        orgType,
        contactName: contactName.trim(),
        phone: phone.trim(),
        email: email.trim() ? email.trim() : undefined,
        activityTitle: activityTitle.trim(),
        activityDescription: activityDescription.trim(),
        location: location.trim(),
        proposedDate,
        volunteersNeeded: volunteersNeeded.trim() ? Number(volunteersNeeded) : undefined,
        supportTypes,
        notes: notes.trim() ? notes.trim() : undefined,
        website,
      });
      setSubmitted(true);
    } catch (error) {
      setSubmitError(extractApiErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-5 p-4 py-10">
      <div className="text-center space-y-3">
        <img
          src={dorakLockup}
          alt={AR.brand.lockupAlt}
          className="mx-auto h-auto w-[220px] sm:w-[250px]"
        />
        <h1 className="text-xl sm:text-2xl font-black text-mnu-500">
          {AR.brand.platform}{' '}
          <span dir="ltr" className="inline-block text-mnu-gold">
            {AR.brand.platformLatin}
          </span>
        </h1>
      </div>

      {submitted ? (
        <div className="glass-card w-full max-w-2xl rounded-3xl p-8 sm:p-10 text-center space-y-4 relative overflow-hidden">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 border border-emerald-200">
            <CheckCircle2 className="h-8 w-8 text-emerald-500" />
          </span>
          <h2 className="text-lg font-black text-slate-800">{AR.partnership.successTitle}</h2>
          <p className="text-sm font-semibold text-slate-500">{AR.partnership.successText}</p>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 rounded-2xl bg-mnu-500 px-5 py-3 text-xs font-extrabold text-white transition hover:bg-mnu-600 shadow-lg shadow-mnu-500/25"
          >
            <ArrowRight className="h-4 w-4" />
            {AR.partnership.backToLogin}
          </Link>
        </div>
      ) : (
        <div className="glass-card w-full max-w-2xl rounded-3xl p-6 sm:p-8 space-y-6 relative overflow-hidden">
          <div className="text-center space-y-3">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-mnu-100 border border-mnu-500/20">
              <Handshake className="h-6 w-6 text-mnu-gold" />
            </span>
            <h2 className="text-base font-extrabold text-slate-800">{AR.partnership.formTitle}</h2>
            <p className="text-xs leading-relaxed text-slate-500">{AR.partnership.formIntro}</p>
          </div>

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="partnership-org-name"
                label={AR.partnership.orgName}
                required
                value={orgName}
                onChange={setOrgName}
                error={fieldErrors.orgName}
                Icon={Building2}
              />
              <FieldShell id="partnership-org-type" label={AR.partnership.orgType}>
                <select
                  id="partnership-org-type"
                  value={orgType}
                  onChange={(event) => setOrgType(event.target.value as PartnershipOrgType)}
                  className="w-full px-4 py-3 bg-white/80 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
                >
                  {PARTNERSHIP_ORG_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {AR.partnership.orgTypes[value]}
                    </option>
                  ))}
                </select>
              </FieldShell>
              <TextField
                id="partnership-contact-name"
                label={AR.partnership.contactName}
                required
                value={contactName}
                onChange={setContactName}
                error={fieldErrors.contactName}
                Icon={User}
              />
              <TextField
                id="partnership-phone"
                label={AR.partnership.phone}
                required
                value={phone}
                onChange={setPhone}
                error={fieldErrors.phone}
                Icon={Phone}
                type="tel"
                dir="ltr"
              />
            </div>

            <TextField
              id="partnership-email"
              label={AR.partnership.email}
              value={email}
              onChange={setEmail}
              error={fieldErrors.email}
              Icon={Mail}
              type="email"
              dir="ltr"
            />

            <TextField
              id="partnership-activity-title"
              label={AR.partnership.activityTitle}
              required
              value={activityTitle}
              onChange={setActivityTitle}
              error={fieldErrors.activityTitle}
              Icon={FileText}
            />

            <FieldShell
              id="partnership-activity-description"
              label={AR.partnership.activityDescription}
              required
              error={fieldErrors.activityDescription}
            >
              <textarea
                id="partnership-activity-description"
                value={activityDescription}
                onChange={(event) => setActivityDescription(event.target.value)}
                rows={4}
                aria-invalid={Boolean(fieldErrors.activityDescription)}
                className="w-full px-4 py-3 bg-white/80 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
              />
            </FieldShell>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="partnership-location"
                label={AR.partnership.location}
                required
                value={location}
                onChange={setLocation}
                error={fieldErrors.location}
                Icon={MapPin}
              />
              <TextField
                id="partnership-proposed-date"
                label={AR.partnership.proposedDate}
                required
                value={proposedDate}
                onChange={setProposedDate}
                error={fieldErrors.proposedDate}
                Icon={CalendarDays}
                type="date"
              />
            </div>

            <TextField
              id="partnership-volunteers-needed"
              label={AR.partnership.volunteersNeeded}
              value={volunteersNeeded}
              onChange={setVolunteersNeeded}
              error={fieldErrors.volunteersNeeded}
              Icon={Users}
              type="number"
              dir="ltr"
            />

            <FieldShell
              id="partnership-support-types"
              label={AR.partnership.supportTypes}
              error={fieldErrors.supportTypes}
            >
              <div className="flex flex-wrap gap-2" role="group" aria-label={AR.partnership.supportTypes}>
                {PARTNERSHIP_SUPPORT_TYPES.map((value) => {
                  const selected = supportTypes.includes(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => toggleSupportType(value)}
                      aria-pressed={selected}
                      className={`rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer ${
                        selected
                          ? 'bg-mnu-500 text-white shadow-md'
                          : 'border border-slate-200 bg-white/70 text-slate-600 hover:border-mnu-500/50'
                      }`}
                    >
                      {AR.partnership.supportTypeLabels[value]}
                    </button>
                  );
                })}
              </div>
            </FieldShell>

            <FieldShell id="partnership-notes" label={AR.partnership.notes}>
              <textarea
                id="partnership-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={3}
                className="w-full px-4 py-3 bg-white/80 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-mnu-500/40"
              />
            </FieldShell>

            {/* Honeypot: hidden from humans; bots that fill it are silently
                dropped by the server while still seeing a success. */}
            <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
              <label htmlFor="partnership-website">Website</label>
              <input
                id="partnership-website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-mnu-500 hover:bg-mnu-600 disabled:opacity-60 text-white text-xs font-extrabold transition shadow-lg shadow-mnu-500/25 cursor-pointer"
            >
              <Send className="h-4 w-4" />
              {submitting ? AR.partnership.submitting : AR.partnership.submit}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
