// Package cache provides a bounded, concurrency-safe TTL cache with built-in
// singleflight coalescing and stale-value metadata.
package cache

import (
	"container/list"
	"context"
	"fmt"
	"strings"
	"sync"
	"time"
)

const defaultMaxEntries = 256

// Meta describes the freshness and cache status of a returned value.
type Meta struct {
	Hit        bool    `json:"hit"`
	AgeSeconds float64 `json:"ageSeconds"`
	Stale      bool    `json:"stale"`
}

// Option configures a TTLCache.
type Option[K comparable, V any] func(*TTLCache[K, V])

// WithStaleTTL allows GetOrLoad to return an expired (stale) entry when the
// loader fails, provided the entry's age does not exceed ttl + staleTTL.
func WithStaleTTL[K comparable, V any](d time.Duration) Option[K, V] {
	return func(c *TTLCache[K, V]) {
		if d > 0 {
			c.staleTTL = d
		}
	}
}

// WithClock overrides the clock used for TTL and age calculations (for tests).
func WithClock[K comparable, V any](now func() time.Time) Option[K, V] {
	return func(c *TTLCache[K, V]) {
		if now != nil {
			c.now = now
		}
	}
}

type entry[K comparable, V any] struct {
	key       K
	value     V
	createdAt time.Time
	expiresAt time.Time
	elem      *list.Element
}

type flight[V any] struct {
	done        chan struct{}
	val         V
	err         error
	invalidated bool
}

// TTLCache is a bounded LRU+TTL cache with singleflight coalescing on GetOrLoad.
type TTLCache[K comparable, V any] struct {
	mu         sync.Mutex
	maxEntries int
	ttl        time.Duration
	staleTTL   time.Duration
	now        func() time.Time

	entries map[K]*entry[K, V]
	lru     *list.List // front = most recently used, back = least recently used
	flights map[K]*flight[V]
}

// New creates a bounded TTLCache with the given maximum entry count and TTL.
// If maxEntries <= 0, it defaults to 256.
func New[K comparable, V any](maxEntries int, ttl time.Duration, opts ...Option[K, V]) *TTLCache[K, V] {
	if maxEntries <= 0 {
		maxEntries = defaultMaxEntries
	}
	c := &TTLCache[K, V]{
		maxEntries: maxEntries,
		ttl:        ttl,
		now:        time.Now,
		entries:    make(map[K]*entry[K, V], maxEntries),
		lru:        list.New(),
		flights:    make(map[K]*flight[V]),
	}
	for _, opt := range opts {
		opt(c)
	}
	return c
}

// Get returns a fresh cached value if present and not expired.
func (c *TTLCache[K, V]) Get(key K) (V, Meta, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()
	e, ok := c.entries[key]
	if !ok {
		var zero V
		return zero, Meta{}, false
	}
	if !now.Before(e.expiresAt) {
		var zero V
		return zero, Meta{}, false
	}
	c.lru.MoveToFront(e.elem)
	return e.value, Meta{
		Hit:        true,
		AgeSeconds: nonNegativeSeconds(now.Sub(e.createdAt)),
		Stale:      false,
	}, true
}

// Peek returns a cached value even if expired, marking Meta.Stale = true when
// past its TTL.
func (c *TTLCache[K, V]) Peek(key K) (V, Meta, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()
	e, ok := c.entries[key]
	if !ok {
		var zero V
		return zero, Meta{}, false
	}
	c.lru.MoveToFront(e.elem)
	return e.value, Meta{
		Hit:        true,
		AgeSeconds: nonNegativeSeconds(now.Sub(e.createdAt)),
		Stale:      !now.Before(e.expiresAt),
	}, true
}

// Set stores a value in the cache with the configured TTL, evicting the
// least-recently-used entry if the cache is at capacity.
func (c *TTLCache[K, V]) Set(key K, val V) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.setLocked(key, val, c.now())
}

func (c *TTLCache[K, V]) setLocked(key K, val V, now time.Time) {
	if e, ok := c.entries[key]; ok {
		e.value = val
		e.createdAt = now
		e.expiresAt = now.Add(c.ttl)
		c.lru.MoveToFront(e.elem)
		return
	}
	if len(c.entries) >= c.maxEntries {
		if oldest := c.lru.Back(); oldest != nil {
			c.lru.Remove(oldest)
			delete(c.entries, oldest.Value.(K))
		}
	}
	elem := c.lru.PushFront(key)
	c.entries[key] = &entry[K, V]{
		key:       key,
		value:     val,
		createdAt: now,
		expiresAt: now.Add(c.ttl),
		elem:      elem,
	}
}

// GetOrLoad returns a fresh cached value or coalesces concurrent loads for the
// same key so only one loader invocation runs at a time.
func (c *TTLCache[K, V]) GetOrLoad(ctx context.Context, key K, loader func(context.Context) (V, error)) (V, Meta, error) {
	if err := ctx.Err(); err != nil {
		var zero V
		return zero, Meta{}, err
	}
	c.mu.Lock()
	now := c.now()
	if e, ok := c.entries[key]; ok && now.Before(e.expiresAt) {
		c.lru.MoveToFront(e.elem)
		val := e.value
		meta := Meta{
			Hit:        true,
			AgeSeconds: nonNegativeSeconds(now.Sub(e.createdAt)),
			Stale:      false,
		}
		c.mu.Unlock()
		return val, meta, nil
	}

	if f, ok := c.flights[key]; ok {
		c.mu.Unlock()
		return c.waitFlight(ctx, key, f)
	}

	f := &flight[V]{done: make(chan struct{})}
	c.flights[key] = f
	c.mu.Unlock()

	// Run loader with a non-cancelled context derived from ctx so one caller
	// cancelling does not abort the shared flight for other waiters.
	flightCtx := context.WithoutCancel(ctx)
	var (
		val V
		err error
	)
	func() {
		defer func() {
			if r := recover(); r != nil {
				err = fmt.Errorf("cache loader panic: %v", r)
			}
		}()
		val, err = loader(flightCtx)
	}()

	c.mu.Lock()
	now = c.now()
	if cur, ok := c.flights[key]; ok && cur == f {
		delete(c.flights, key)
	}
	f.val = val
	f.err = err
	if err == nil && !f.invalidated {
		c.setLocked(key, val, now)
	}
	close(f.done)

	// If loader failed, check whether a stale entry is eligible to serve.
	if err != nil {
		if staleVal, meta, ok := c.staleFallbackLocked(key, now); ok {
			c.mu.Unlock()
			return staleVal, meta, nil
		}
		c.mu.Unlock()
		var zero V
		return zero, Meta{}, err
	}
	c.mu.Unlock()
	if ctxErr := ctx.Err(); ctxErr != nil {
		var zero V
		return zero, Meta{}, ctxErr
	}
	return val, Meta{Hit: false, AgeSeconds: 0, Stale: false}, nil
}

func (c *TTLCache[K, V]) waitFlight(ctx context.Context, key K, f *flight[V]) (V, Meta, error) {
	select {
	case <-ctx.Done():
		var zero V
		return zero, Meta{}, ctx.Err()
	case <-f.done:
	}

	if f.err == nil {
		return f.val, Meta{Hit: false, AgeSeconds: 0, Stale: false}, nil
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if staleVal, meta, ok := c.staleFallbackLocked(key, c.now()); ok {
		return staleVal, meta, nil
	}
	var zero V
	return zero, Meta{}, f.err
}

func (c *TTLCache[K, V]) staleFallbackLocked(key K, now time.Time) (V, Meta, bool) {
	if c.staleTTL <= 0 {
		var zero V
		return zero, Meta{}, false
	}
	e, ok := c.entries[key]
	if !ok {
		var zero V
		return zero, Meta{}, false
	}
	maxAge := c.ttl + c.staleTTL
	if now.Sub(e.createdAt) > maxAge {
		var zero V
		return zero, Meta{}, false
	}
	c.lru.MoveToFront(e.elem)
	return e.value, Meta{
		Hit:        true,
		AgeSeconds: nonNegativeSeconds(now.Sub(e.createdAt)),
		Stale:      true,
	}, true
}

// Invalidate removes a single key from the cache and marks any in-flight load
// for that key so its result will not be stored.
func (c *TTLCache[K, V]) Invalidate(key K) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.deleteLocked(key)
}

// InvalidatePrefix removes all keys whose string representation starts with
// prefix and marks matching in-flight loads as invalidated.
func (c *TTLCache[K, V]) InvalidatePrefix(prefix string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k := range c.entries {
		if strings.HasPrefix(keyString(k), prefix) {
			c.deleteLocked(k)
		}
	}
	for k, f := range c.flights {
		if strings.HasPrefix(keyString(k), prefix) {
			f.invalidated = true
			delete(c.flights, k)
		}
	}
}

// Clear removes all entries and marks all in-flight loads as invalidated.
func (c *TTLCache[K, V]) Clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = make(map[K]*entry[K, V], c.maxEntries)
	c.lru.Init()
	for k, f := range c.flights {
		f.invalidated = true
		delete(c.flights, k)
	}
}

// Len returns the current number of entries stored in the cache.
func (c *TTLCache[K, V]) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.entries)
}

func (c *TTLCache[K, V]) deleteLocked(key K) {
	if e, ok := c.entries[key]; ok {
		c.lru.Remove(e.elem)
		delete(c.entries, key)
	}
	if f, ok := c.flights[key]; ok {
		f.invalidated = true
		delete(c.flights, key)
	}
}

func keyString[K comparable](k K) string {
	if s, ok := any(k).(string); ok {
		return s
	}
	return fmt.Sprint(k)
}

func nonNegativeSeconds(d time.Duration) float64 {
	if d < 0 {
		return 0
	}
	return d.Seconds()
}
