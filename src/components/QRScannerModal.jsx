import { useEffect, useRef, useState } from 'react';
import { Scanner } from '@yudiel/react-qr-scanner';
import apiClient from '../api/axios';

export default function QRScannerModal({ isOpen, onClose, onSuccess }) {
  const [error, setError] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  const scanLockRef = useRef(false);
  const resetTimerRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setError('');
      setIsScanning(false);
      scanLockRef.current = false;
    }

    return () => {
      clearTimeout(resetTimerRef.current);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleScan = async (scannedData) => {
    // Prevent repeated camera callbacks from submitting the same QR.
    if (scanLockRef.current) return;

    const qrToken = Array.isArray(scannedData)
      ? scannedData.find((item) => item?.rawValue)?.rawValue?.trim()
      : scannedData?.rawValue?.trim();

    if (!qrToken) {
      setError('Could not read a QR code from the camera.');
      return;
    }

    scanLockRef.current = true;
    setIsScanning(true);
    setError('');

    try {
      const response = await apiClient.post('/trips/qr-scan', {
        qrToken,
      });

      // Pass the entire response so the dashboard can use the updated trip
      // and scan result, not just the success message.
      onSuccess(response.data);

      onClose();
    } catch (err) {
      console.error('[QRScannerModal] Scan failed:', err);

      setError(
        err.response?.data?.error ||
        err.message ||
        'Scan failed. Please try again.',
      );

      clearTimeout(resetTimerRef.current);

      resetTimerRef.current = setTimeout(() => {
        scanLockRef.current = false;
        setIsScanning(false);
      }, 2000);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[9999] p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden relative">
        <div className="bg-blue-900 text-white p-4 flex justify-between items-center">
          <h2 className="font-bold">Scan Van QR Code</h2>

          <button
            type="button"
            onClick={onClose}
            className="text-white hover:text-gray-300 text-xl font-bold"
            aria-label="Close scanner"
          >
            &times;
          </button>
        </div>

        <div className="p-4 bg-black relative">
          <Scanner
            onScan={handleScan}
            onError={() => {
              setError('Camera error. Please check camera permissions.');
            }}
            components={{
              tracker: true,
              audio: true,
            }}
          />

          {isScanning && (
            <div className="absolute inset-0 bg-white/20 flex items-center justify-center backdrop-blur-sm">
              <span className="bg-blue-600 text-white px-4 py-2 rounded-full font-bold animate-pulse">
                Processing Scan...
              </span>
            </div>
          )}
        </div>

        {error && (
          <div className="bg-red-100 text-red-700 p-3 text-center text-sm font-semibold border-t border-red-200">
            {error}
          </div>
        )}

        <div className="p-4 text-center text-sm text-gray-500">
          Point the camera at the van's permanent QR sticker. The system
          determines the next valid action from the van's current trip state.
        </div>
      </div>
    </div>
  );
}
