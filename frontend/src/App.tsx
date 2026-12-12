import React, { useEffect, useRef, useState } from 'react';

type SimulationMode = 'normal' | 'delay' | 'timeout' | 'empty' | 'error' | 'flaky';

interface HotelOffer {
  hotelId: string;
  name: string;
  price: number;
  supplier: 'Supplier A' | 'Supplier B';
}

type SearchResponse =
  | { status: 'FOUND'; bestRate: HotelOffer; warnings?: string[] }
  | { status: 'NO_RESULTS'; message: string; bestRate: null; warnings?: string[] };

export default function App() {
  const [city, setCity] = useState('New York');
  const [checkIn, setCheckIn] = useState('2026-12-20');
  const [checkOut, setCheckOut] = useState('2026-12-23');
  const [supplierAMode, setSupplierAMode] = useState<SimulationMode>('normal');
  const [supplierBMode, setSupplierBMode] = useState<SimulationMode>('normal');

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    abortRef.current?.abort();

    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch('/api/search-hotels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city,
          checkIn,
          checkOut,
          simulation: {
            supplierA: { mode: supplierAMode },
            supplierB: { mode: supplierBMode },
          },
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let data: Record<string, unknown> = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          if (!response.ok) {
            throw new Error(`Request failed with status ${response.status}`);
          }
          throw new Error('Received an invalid response from the server.');
        }
      }

      if (!response.ok) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : `Request failed with status ${response.status}`
        );
      }

      setResult(data as unknown as SearchResponse);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Search cancelled by user.');
      } else {
        setError(err instanceof Error ? err.message : 'An unexpected error occurred.');
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  return (
    <main>
      <h1>Hotel Rate Comparator</h1>

      <form onSubmit={handleSearch}>
        <label>
          City
          <input
            type="text"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="e.g. New York"
            required
          />
        </label>

        <label>
          Check-in Date
          <input
            type="date"
            value={checkIn}
            onChange={(e) => setCheckIn(e.target.value)}
            required
          />
        </label>

        <label>
          Check-out Date
          <input
            type="date"
            value={checkOut}
            onChange={(e) => setCheckOut(e.target.value)}
            required
          />
        </label>

        <details>
          <summary>Supplier Simulation Options (Optional)</summary>
          <div className="sim-grid">
            <label>
              Supplier A Mode
              <select
                value={supplierAMode}
                onChange={(e) => setSupplierAMode(e.target.value as SimulationMode)}
              >
                <option value="normal">Normal</option>
                <option value="delay">Slow (2s delay)</option>
                <option value="timeout">Timeout (&gt;5s)</option>
                <option value="flaky">Flaky (fails 2x, then succeeds)</option>
                <option value="empty">Empty response</option>
                <option value="error">Server error (503)</option>
              </select>
            </label>

            <label>
              Supplier B Mode
              <select
                value={supplierBMode}
                onChange={(e) => setSupplierBMode(e.target.value as SimulationMode)}
              >
                <option value="normal">Normal</option>
                <option value="delay">Slow (2s delay)</option>
                <option value="timeout">Timeout (&gt;5s)</option>
                <option value="flaky">Flaky (fails 2x, then succeeds)</option>
                <option value="empty">Empty response</option>
                <option value="error">Server error (503)</option>
              </select>
            </label>
          </div>
        </details>

        <div className="actions">
          <button type="submit" disabled={loading}>
            {loading ? 'Searching...' : 'Find Best Rate'}
          </button>
          {loading && (
            <button type="button" className="cancel" onClick={handleCancel}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {loading && (
        <div className="status-box status-loading" role="status">
          Comparing live rates from Supplier A and Supplier B via Temporal...
        </div>
      )}

      {error && (
        <div className="status-box status-error" role="alert">
          <strong>Error:</strong> {error}
        </div>
      )}

      {result && result.status === 'NO_RESULTS' && (
        <div className="status-box status-empty">
          <strong>{result.message}</strong>
          {result.warnings && result.warnings.length > 0 && (
            <div className="warnings">Note: {result.warnings.join(' | ')}</div>
          )}
        </div>
      )}

      {result && result.status === 'FOUND' && (
        <section className="result-card" aria-live="polite">
          <h2>{result.bestRate.name}</h2>
          <p>
            <strong>Price:</strong> ${result.bestRate.price}
          </p>
          <p>
            <strong>Supplier:</strong> {result.bestRate.supplier}
          </p>
          {result.warnings && result.warnings.length > 0 && (
            <div className="warnings">Partial warning: {result.warnings.join(' | ')}</div>
          )}
        </section>
      )}
    </main>
  );
}
