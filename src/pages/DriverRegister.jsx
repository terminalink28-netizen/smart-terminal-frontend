
import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient from '../api/axios';

const DRIVER_ID_RE = /^DRV-\d{3,}$/i;
const PHONE_RE = /^(\+?63|0)9\d{9}$/;
const PLATE_RE = /^[A-Z0-9\- ]{4,15}$/i;
const PIN_MIN = 4;
const MAX_FILE_MB = 5;

function extractErrorMessage(err) {
  const serverMsg = err?.response?.data?.error ?? err?.response?.data?.message;
  if (serverMsg) return serverMsg;
  if (err?.code === 'ECONNABORTED') return 'The request timed out. Please try again.';
  if (err?.request) return 'Network error — could not reach the server.';
  return err?.message ?? 'Something went wrong. Please try again.';
}

export default function DriverRegister() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [form, setForm] = useState({
    name: '',
    driverId: '',
    contactNumber: '',
    pin: '',
    confirmPin: '',
    plateNumber: '',
    capacity: '',
    requestedMunicipalityId: '',
    requestedCooperativeId: '',
  });

  const [municipalities, setMunicipalities] = useState([]);
  const [cooperatives, setCooperatives] = useState([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState('');

  const [licenseFile, setLicenseFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [assignedPlate, setAssignedPlate] = useState('');

  // =====================================================
  // LOAD MUNICIPALITIES AND COOPERATIVES
  // =====================================================

  useEffect(() => {
    let active = true;

    const loadRegistrationOptions = async () => {
      try {
        setLoadingOptions(true);
        setOptionsError('');

        const { data } = await apiClient.get('/drivers/registration-options');

        if (!active) return;

        setMunicipalities(
          Array.isArray(data.municipalities) ? data.municipalities : []
        );

        setCooperatives(
          Array.isArray(data.cooperatives) ? data.cooperatives : []
        );
      } catch (err) {
        if (active) {
          setOptionsError(extractErrorMessage(err));
        }
      } finally {
        if (active) setLoadingOptions(false);
      }
    };

    loadRegistrationOptions();

    return () => {
      active = false;
    };
  }, []);

  // =====================================================
  // FILTER COOPERATIVES BY SELECTED MUNICIPALITY
  // =====================================================

  const availableCooperatives = cooperatives.filter((cooperative) =>
    Array.isArray(cooperative.municipalityIds) &&
    cooperative.municipalityIds.includes(form.requestedMunicipalityId)
  );

  // =====================================================
  // FORM INPUT HANDLER
  // =====================================================

  const change = (e) => {
    const { name, value } = e.target;

    setForm((previous) => {
      const updated = {
        ...previous,
        [name]: value,
      };

      // Changing municipality resets the preferred cooperative.
      if (name === 'requestedMunicipalityId') {
        updated.requestedCooperativeId = '';
      }

      return updated;
    });

    setErrors((previous) => ({
      ...previous,
      [name]: '',
      ...(name === 'requestedMunicipalityId'
        ? { requestedCooperativeId: '' }
        : {}),
    }));

    if (serverError) setServerError('');
  };

  // =====================================================
  // LICENSE UPLOAD
  // =====================================================

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = [
      'image/jpeg',
      'image/png',
      'application/pdf',
    ];

    if (!allowed.includes(file.type)) {
      setErrors((previous) => ({
        ...previous,
        license: 'Only JPG, PNG, or PDF files are allowed.',
      }));
      return;
    }

    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setErrors((previous) => ({
        ...previous,
        license: `File must be ${MAX_FILE_MB}MB or smaller.`,
      }));
      return;
    }

    setErrors((previous) => ({
      ...previous,
      license: '',
    }));

    setLicenseFile(file);

    if (file.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(file));
    } else {
      setPreviewUrl(null);
    }
  };

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    setLicenseFile(null);
    setPreviewUrl(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // =====================================================
  // VALIDATION
  // =====================================================

  const validate = () => {
    const e = {};

    const name = form.name.trim();
    const driverId = form.driverId.trim();
    const contact = form.contactNumber.trim();
    const plate = form.plateNumber.trim();
    const cap = Number(form.capacity);

    if (!name) {
      e.name = 'Full name is required.';
    }

    if (!driverId) {
      e.driverId = 'Choose a login ID.';
    } else if (!DRIVER_ID_RE.test(driverId)) {
      e.driverId = 'Format: DRV- followed by at least 3 digits (e.g. DRV-001).';
    }

    if (!contact) {
      e.contactNumber = 'Contact number is required.';
    } else if (!PHONE_RE.test(contact)) {
      e.contactNumber = 'Enter a valid PH mobile number (e.g. 09171234567).';
    }

    if (!form.pin) {
      e.pin = 'A PIN is required.';
    } else if (form.pin.length < PIN_MIN || form.pin.length > 12) {
      e.pin = 'PIN must contain between 4 and 12 characters.';
    }

    if (form.confirmPin !== form.pin) {
      e.confirmPin = 'PINs do not match.';
    }

    if (!plate) {
      e.plateNumber = "Your van's plate number is required.";
    } else if (!PLATE_RE.test(plate)) {
      e.plateNumber = 'Use letters, numbers, spaces, or dashes only (4–15 chars).';
    }

    if (!form.capacity) {
      e.capacity = 'Van capacity is required.';
    } else if (!Number.isInteger(cap) || cap < 1 || cap > 30) {
      e.capacity = 'Enter a whole number between 1 and 30.';
    }

    if (!form.requestedMunicipalityId) {
      e.requestedMunicipalityId = 'Please select your municipality.';
    }

    if (!form.requestedCooperativeId) {
      e.requestedCooperativeId = 'Please select your preferred cooperative.';
    }

    if (!licenseFile) {
      e.license = "A photo of your driver's license is required.";
    }

    return e;
  };

  // =====================================================
  // SUBMIT REGISTRATION
  // =====================================================

  const handleSubmit = async (e) => {
    e.preventDefault();

    const validationErrors = validate();

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSubmitting(true);
    setServerError('');

    try {
      const payload = new FormData();

      payload.append('name', form.name.trim());
      payload.append('driverId', form.driverId.trim().toUpperCase());
      payload.append('contactNumber', form.contactNumber.trim());
      payload.append('pin', form.pin);
      payload.append('plateNumber', form.plateNumber.trim().toUpperCase());
      payload.append('capacity', form.capacity);
      payload.append('requestedMunicipalityId', form.requestedMunicipalityId);
      payload.append('requestedCooperativeId', form.requestedCooperativeId);
      payload.append('licensePhoto', licenseFile);

      const { data } = await apiClient.post(
        '/drivers/register',
        payload,
        {
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        }
      );

      setAssignedPlate(
        data?.driver?.assignedVan?.plateNumber ??
        form.plateNumber.trim().toUpperCase()
      );

      setSubmitted(true);
    } catch (err) {
      setServerError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  // =====================================================
  // SUCCESS SCREEN
  // =====================================================

  if (submitted) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center px-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8 text-center">
          <div className="text-5xl mb-3" aria-hidden="true">
            ✅
          </div>

          <h1 className="text-xl font-black text-slate-900">
            Registration submitted
          </h1>

          <p className="text-sm text-slate-500 mt-3 leading-relaxed">
            An admin will review your details, license photo, and van{' '}
            <strong>{assignedPlate}</strong>.

            {' '}Your requested municipality and cooperative will also be reviewed.
            Your actual cooperative assignment will be confirmed by an admin.

            Once approved, you can log in with the Login ID and PIN you created.
          </p>

          <button
            onClick={() => navigate('/login')}
            className="mt-6 w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-lg transition"
          >
            Back to login
          </button>
        </div>
      </div>
    );
  }

  // =====================================================
  // REGISTRATION FORM
  // =====================================================

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-8">

        <div className="text-center mb-6">
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900">
            Driver Registration
          </h1>

          <p className="text-sm text-slate-500 mt-2">
            Register yourself and your van — an admin reviews every application before it's active.
          </p>
        </div>

        {serverError && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">
            ⚠️ {serverError}
          </div>
        )}

        {optionsError && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">
            ⚠️ Could not load municipality and cooperative choices: {optionsError}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="block mt-2 font-bold underline"
            >
              Reload registration page
            </button>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-5"
          noValidate
        >

          {/* DRIVER DETAILS */}

          <div className="space-y-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest border-b pb-1">
              Your Details
            </h3>

            <FormField label="Full Name" required error={errors.name}>
              <input
                name="name"
                type="text"
                value={form.name}
                onChange={change}
                placeholder="e.g. Juan dela Cruz"
                autoComplete="name"
                className={inputCls(errors.name)}
              />
            </FormField>

            <FormField
              label="Choose a Login ID"
              required
              error={errors.driverId}
              hint="Format: DRV- followed by numbers, e.g. DRV-001"
            >
              <input
                name="driverId"
                type="text"
                value={form.driverId}
                onChange={change}
                placeholder="DRV-001"
                autoComplete="off"
                className={`${inputCls(errors.driverId)} uppercase`}
              />
            </FormField>

            <FormField
              label="Contact Number"
              required
              error={errors.contactNumber}
              hint="Used by dispatch and admin to reach you"
            >
              <input
                name="contactNumber"
                type="tel"
                value={form.contactNumber}
                onChange={change}
                placeholder="09171234567"
                autoComplete="tel"
                className={inputCls(errors.contactNumber)}
              />
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="PIN" required error={errors.pin}>
                <input
                  name="pin"
                  type="password"
                  value={form.pin}
                  onChange={change}
                  placeholder="At least 4 characters"
                  autoComplete="new-password"
                  className={inputCls(errors.pin)}
                />
              </FormField>

              <FormField
                label="Confirm PIN"
                required
                error={errors.confirmPin}
              >
                <input
                  name="confirmPin"
                  type="password"
                  value={form.confirmPin}
                  onChange={change}
                  placeholder="Re-enter PIN"
                  autoComplete="new-password"
                  className={inputCls(errors.confirmPin)}
                />
              </FormField>
            </div>
          </div>

          {/* MUNICIPALITY AND COOPERATIVE */}

          <div className="space-y-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest border-b pb-1">
              Your Municipality and Cooperative
            </h3>

            <p className="text-xs text-slate-500">
              Select where you are requesting to operate and your preferred cooperative.
              An administrator will review your choices.
            </p>

            <FormField
              label="Municipality"
              required
              error={errors.requestedMunicipalityId}
            >
              <select
                name="requestedMunicipalityId"
                value={form.requestedMunicipalityId}
                onChange={change}
                disabled={loadingOptions || municipalities.length === 0}
                className={inputCls(errors.requestedMunicipalityId)}
              >
                <option value="">
                  {loadingOptions
                    ? 'Loading municipalities...'
                    : 'Select your municipality'}
                </option>

                {municipalities.map((municipality) => (
                  <option key={municipality.id} value={municipality.id}>
                    {municipality.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField
              label="Preferred Cooperative"
              required
              error={errors.requestedCooperativeId}
            >
              <select
                name="requestedCooperativeId"
                value={form.requestedCooperativeId}
                onChange={change}
                disabled={
                  !form.requestedMunicipalityId ||
                  availableCooperatives.length === 0
                }
                className={inputCls(errors.requestedCooperativeId)}
              >
                <option value="">
                  {!form.requestedMunicipalityId
                    ? 'Select municipality first'
                    : availableCooperatives.length === 0
                      ? 'No active cooperative available'
                      : 'Select your preferred cooperative'}
                </option>

                {availableCooperatives.map((cooperative) => (
                  <option key={cooperative.id} value={cooperative.id}>
                    {cooperative.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          {/* VAN DETAILS */}

          <div className="space-y-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest border-b pb-1">
              Your Van
            </h3>

            <FormField
              label="Plate Number"
              required
              error={errors.plateNumber}
            >
              <input
                name="plateNumber"
                type="text"
                value={form.plateNumber}
                onChange={change}
                placeholder="e.g. ABC-1234"
                autoComplete="off"
                maxLength={15}
                className={`${inputCls(errors.plateNumber)} uppercase`}
              />
            </FormField>

            <FormField
              label="Capacity"
              required
              error={errors.capacity}
              hint="Seats (1–30)"
            >
              <input
                name="capacity"
                type="number"
                min={1}
                max={30}
                value={form.capacity}
                onChange={change}
                placeholder="e.g. 14"
                className={inputCls(errors.capacity)}
              />
            </FormField>
          </div>

          {/* LICENSE UPLOAD */}

          <FormField
            label="Driver's License Photo"
            required
            error={errors.license}
            hint="JPG, PNG, or PDF — max 5MB"
          >
            {!licenseFile ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full border-2 border-dashed border-slate-300 rounded-lg py-6 flex flex-col items-center gap-2 text-slate-500 hover:border-blue-400 hover:text-blue-600 transition"
              >
                <span className="text-2xl" aria-hidden="true">
                  📄
                </span>

                <span className="text-sm font-semibold">
                  Tap to upload a photo
                </span>
              </button>
            ) : (
              <div className="border border-slate-200 rounded-lg p-3 flex items-center gap-3">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="License preview"
                    className="w-16 h-16 object-cover rounded-lg border"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-lg border bg-slate-50 flex items-center justify-center text-2xl">
                    📄
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-800 truncate">
                    {licenseFile.name}
                  </p>

                  <p className="text-xs text-slate-400">
                    {(licenseFile.size / 1024 / 1024).toFixed(1)} MB
                  </p>
                </div>

                <button
                  type="button"
                  onClick={clearFile}
                  className="text-xs font-bold text-red-500 hover:text-red-700 px-2"
                >
                  Remove
                </button>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />
          </FormField>

          {/* SUBMIT */}

          <button
            type="submit"
            disabled={submitting || loadingOptions || !!optionsError}
            className={`w-full py-3 rounded-lg font-bold text-white transition mt-2 ${
              submitting || loadingOptions || optionsError
                ? 'bg-slate-400 cursor-not-allowed'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {submitting ? 'Submitting…' : 'Submit application'}
          </button>
        </form>

        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="text-sm text-blue-600 hover:text-blue-800 font-medium"
          >
            Already have an account? Log in
          </button>
        </div>
      </div>
    </div>
  );
}

// =====================================================
// REUSABLE FORM COMPONENTS
// =====================================================

function inputCls(hasError) {
  return `w-full border rounded-lg px-4 py-3 text-sm focus:outline-none focus:ring-2 transition ${
    hasError
      ? 'border-red-400 bg-red-50 focus:ring-red-300'
      : 'border-slate-300 focus:ring-blue-400 focus:border-blue-400'
  }`;
}

function FormField({ label, required, error, hint, children }) {
  return (
    <div>
      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
        {label} {required && <span className="text-red-500">*</span>}
      </label>

      {children}

      {hint && !error && (
        <p className="text-xs text-slate-400 mt-1">
          {hint}
        </p>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-500 mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
