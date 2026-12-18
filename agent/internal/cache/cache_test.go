package cache

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestSingleflightCoalescing(t *testing.T) {
	c := New[string, string](16, 10*time.Second)

	var calls atomic.Int32
	gate := make(chan struct{})
	started := make(chan struct{}, 1)

	const goroutines = 20
	var wg sync.WaitGroup
	wg.Add(goroutines)

	results := make([]string, goroutines)
	errs := make([]error, goroutines)

	for i := 0; i < goroutines; i++ {
		go func(idx int) {
			defer wg.Done()
			val, _, err := c.GetOrLoad(context.Background(), "system", func(ctx context.Context) (string, error) {
				calls.Add(1)
				select {
				case started <- struct{}{}:
				default:
				}
				<-gate
				return "ok-value", nil
			})
			results[idx] = val
			errs[idx] = err
		}(i)
	}

	<-started
	// Give the remaining goroutines a brief moment to join the in-flight call.
	time.Sleep(15 * time.Millisecond)
	close(gate)
	wg.Wait()

	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 loader call across %d goroutines, got %d", goroutines, got)
	}
	for i := 0; i < goroutines; i++ {
		if errs[i] != nil {
			t.Fatalf("goroutine %d unexpected error: %v", i, errs[i])
		}
		if results[i] != "ok-value" {
			t.Fatalf("goroutine %d got %q, want %q", i, results[i], "ok-value")
		}
	}

	// Subsequent call should hit cache without invoking loader again.
	val, meta, err := c.GetOrLoad(context.Background(), "system", func(ctx context.Context) (string, error) {
		calls.Add(1)
		return "new-value", nil
	})
	if err != nil {
		t.Fatalf("cached GetOrLoad error: %v", err)
	}
	if val != "ok-value" || !meta.Hit || meta.Stale {
		t.Fatalf("unexpected cached result: val=%q meta=%+v", val, meta)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("expected still 1 loader call after cache hit, got %d", got)
	}
}

func TestTTLExpiryAndStaleFallback(t *testing.T) {
	now := time.Date(2026, 12, 18, 6, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	c := New[string, int](16, 5*time.Second, WithClock[string, int](clock), WithStaleTTL[string, int](10*time.Second))

	var loads atomic.Int32
	val, meta, err := c.GetOrLoad(context.Background(), "k1", func(ctx context.Context) (int, error) {
		loads.Add(1)
		return 42, nil
	})
	if err != nil || val != 42 || meta.Hit || meta.Stale || meta.AgeSeconds != 0 {
		t.Fatalf("initial load unexpected: val=%d meta=%+v err=%v", val, meta, err)
	}

	// Advance 3s: still fresh.
	now = now.Add(3 * time.Second)
	val, meta, ok := c.Get("k1")
	if !ok || val != 42 || !meta.Hit || meta.Stale || meta.AgeSeconds != 3 {
		t.Fatalf("fresh Get unexpected: val=%d meta=%+v ok=%v", val, meta, ok)
	}

	// Advance 3s more (total 6s > 5s TTL): Get misses, Peek returns stale.
	now = now.Add(3 * time.Second)
	if _, _, ok := c.Get("k1"); ok {
		t.Fatal("expected Get to miss after TTL expiry")
	}
	val, meta, ok = c.Peek("k1")
	if !ok || val != 42 || !meta.Stale || meta.AgeSeconds != 6 {
		t.Fatalf("stale Peek unexpected: val=%d meta=%+v ok=%v", val, meta, ok)
	}

	// Loader fails at age 6s (within ttl + staleTTL = 15s) -> returns stale value.
	val, meta, err = c.GetOrLoad(context.Background(), "k1", func(ctx context.Context) (int, error) {
		loads.Add(1)
		return 0, errors.New("probe timeout")
	})
	if err != nil || val != 42 || !meta.Stale || !meta.Hit || meta.AgeSeconds != 6 {
		t.Fatalf("expected stale fallback, got val=%d meta=%+v err=%v", val, meta, err)
	}

	// Advance past ttl + staleTTL (total 20s > 15s) -> loader failure surfaces.
	now = now.Add(14 * time.Second)
	_, _, err = c.GetOrLoad(context.Background(), "k1", func(ctx context.Context) (int, error) {
		loads.Add(1)
		return 0, errors.New("probe timeout")
	})
	if err == nil {
		t.Fatal("expected error once staleTTL exceeded")
	}
	if loads.Load() != 3 {
		t.Fatalf("expected 3 loader calls, got %d", loads.Load())
	}
}

func TestBoundedLRUEviction(t *testing.T) {
	c := New[string, int](3, time.Minute)
	c.Set("a", 1)
	c.Set("b", 2)
	c.Set("c", 3)

	// Touch "a" so "b" becomes least recently used.
	if v, _, ok := c.Get("a"); !ok || v != 1 {
		t.Fatalf("expected a=1, got v=%d ok=%v", v, ok)
	}

	c.Set("d", 4)
	if c.Len() != 3 {
		t.Fatalf("expected Len()=3, got %d", c.Len())
	}
	if _, _, ok := c.Get("b"); ok {
		t.Fatal("expected LRU key 'b' to be evicted")
	}
	for _, k := range []string{"a", "c", "d"} {
		if _, _, ok := c.Get(k); !ok {
			t.Fatalf("expected key %q to remain in cache", k)
		}
	}
}

func TestInvalidation(t *testing.T) {
	c := New[string, string](16, time.Minute)
	c.Set("site:alpha.com", "a")
	c.Set("site:beta.com", "b")
	c.Set("service:nginx", "running")

	c.Invalidate("site:alpha.com")
	if _, _, ok := c.Get("site:alpha.com"); ok {
		t.Fatal("expected site:alpha.com to be invalidated")
	}
	if _, _, ok := c.Get("site:beta.com"); !ok {
		t.Fatal("expected site:beta.com to remain")
	}

	c.InvalidatePrefix("site:")
	if _, _, ok := c.Get("site:beta.com"); ok {
		t.Fatal("expected site:beta.com to be invalidated by prefix")
	}
	if _, _, ok := c.Get("service:nginx"); !ok {
		t.Fatal("expected service:nginx to remain after site: prefix invalidation")
	}
}

func TestInvalidateDuringInFlightLoad(t *testing.T) {
	c := New[string, string](16, time.Minute)
	started := make(chan struct{})
	release := make(chan struct{})

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _, _ = c.GetOrLoad(context.Background(), "site:example.com", func(ctx context.Context) (string, error) {
			close(started)
			<-release
			return "stale-data", nil
		})
	}()

	<-started
	c.InvalidatePrefix("site:")
	close(release)
	wg.Wait()

	if _, _, ok := c.Get("site:example.com"); ok {
		t.Fatal("expected invalidated in-flight load not to populate cache")
	}
}

func TestWaiterContextCancellationDoesNotAbortFlight(t *testing.T) {
	c := New[string, string](16, time.Minute)
	started := make(chan struct{})
	release := make(chan struct{})

	ctx1, cancel1 := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	wg.Add(2)

	var err1, err2 error
	var val2 string

	go func() {
		defer wg.Done()
		_, _, err1 = c.GetOrLoad(ctx1, "probe", func(ctx context.Context) (string, error) {
			close(started)
			<-release
			return "healthy", nil
		})
	}()

	<-started
	go func() {
		defer wg.Done()
		val2, _, err2 = c.GetOrLoad(context.Background(), "probe", func(ctx context.Context) (string, error) {
			return "should-not-run", nil
		})
	}()

	time.Sleep(10 * time.Millisecond)
	cancel1()
	close(release)
	wg.Wait()

	if !errors.Is(err1, context.Canceled) {
		t.Fatalf("expected waiter 1 context.Canceled, got %v", err1)
	}
	if err2 != nil || val2 != "healthy" {
		t.Fatalf("expected waiter 2 to succeed with 'healthy', got val=%q err=%v", val2, err2)
	}
}
