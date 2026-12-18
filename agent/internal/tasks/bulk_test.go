package tasks

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRunBulkJobMixedPermissionRejection(t *testing.T) {
	mgr := NewBulkManager()
	var mu sync.Mutex
	executed := make([]string, 0)

	res, err := mgr.RunBulkJob(
		context.Background(),
		BulkJobRequest{
			Action:      BulkActionSSLRenew,
			Domains:     []string{"allowed-1.com", "forbidden.com", "ALLOWED-2.COM"},
			Concurrency: 2,
		},
		[]string{"allowed-1.com", "allowed-2.com"},
		func(_ context.Context, domain string) error {
			mu.Lock()
			executed = append(executed, domain)
			mu.Unlock()
			return nil
		},
	)
	if err != nil {
		t.Fatalf("RunBulkJob: %v", err)
	}

	if res.Status != BulkJobStatusPartialFailure {
		t.Fatalf("status = %q, want %q", res.Status, BulkJobStatusPartialFailure)
	}
	if res.Total != 3 || res.Succeeded != 2 || res.Rejected != 1 || res.Failed != 0 {
		t.Fatalf("unexpected summary: %+v", res)
	}
	if len(executed) != 2 {
		t.Fatalf("expected 2 executed domains, got %v", executed)
	}

	byDomain := make(map[string]BulkItemResult, len(res.Items))
	for _, item := range res.Items {
		byDomain[item.Domain] = item
	}
	if byDomain["forbidden.com"].Status != BulkItemStatusRejected {
		t.Errorf("forbidden.com status = %q, want %q", byDomain["forbidden.com"].Status, BulkItemStatusRejected)
	}
	if byDomain["forbidden.com"].Attempt != 0 {
		t.Errorf("forbidden.com attempt = %d, want 0", byDomain["forbidden.com"].Attempt)
	}
	if byDomain["allowed-1.com"].Status != BulkItemStatusSucceeded || byDomain["allowed-2.com"].Status != BulkItemStatusSucceeded {
		t.Errorf("expected allowed domains to succeed: %+v", byDomain)
	}
}

func TestRunBulkJobBoundedConcurrency(t *testing.T) {
	mgr := NewBulkManager()
	var active atomic.Int32
	var maxObserved atomic.Int32

	domains := []string{"d1.com", "d2.com", "d3.com", "d4.com", "d5.com", "d6.com", "d7.com", "d8.com"}
	res, err := mgr.RunBulkJob(
		context.Background(),
		BulkJobRequest{
			Action:      BulkActionCachePurge,
			Domains:     domains,
			Concurrency: 2,
		},
		domains,
		func(_ context.Context, _ string) error {
			cur := active.Add(1)
			for {
				prev := maxObserved.Load()
				if cur <= prev || maxObserved.CompareAndSwap(prev, cur) {
					break
				}
			}
			time.Sleep(15 * time.Millisecond)
			active.Add(-1)
			return nil
		},
	)
	if err != nil {
		t.Fatalf("RunBulkJob: %v", err)
	}
	if res.Status != BulkJobStatusCompleted {
		t.Fatalf("status = %q, want %q", res.Status, BulkJobStatusCompleted)
	}
	if got := maxObserved.Load(); got > 2 {
		t.Fatalf("max concurrent executions = %d, want <= 2", got)
	}
	if maxObserved.Load() < 1 {
		t.Fatalf("expected at least 1 execution, got %d", maxObserved.Load())
	}
}

func TestRetryFailedOnlyRetriesFailedItems(t *testing.T) {
	mgr := NewBulkManager()
	var mu sync.Mutex
	calls := make(map[string]int)
	failOnce := true

	initial, err := mgr.RunBulkJob(
		context.Background(),
		BulkJobRequest{
			Action:      BulkActionGitDeploy,
			Domains:     []string{"ok.com", "flaky.com", "unauthorized.com"},
			Concurrency: 2,
		},
		[]string{"ok.com", "flaky.com"},
		func(_ context.Context, domain string) error {
			mu.Lock()
			calls[domain]++
			shouldFail := domain == "flaky.com" && failOnce
			mu.Unlock()
			if shouldFail {
				return errors.New("temporary git fetch error")
			}
			return nil
		},
	)
	if err != nil {
		t.Fatalf("RunBulkJob: %v", err)
	}
	if initial.Status != BulkJobStatusPartialFailure {
		t.Fatalf("initial status = %q, want %q", initial.Status, BulkJobStatusPartialFailure)
	}
	if initial.Succeeded != 1 || initial.Failed != 1 || initial.Rejected != 1 {
		t.Fatalf("unexpected initial summary: %+v", initial)
	}

	mu.Lock()
	failOnce = false
	mu.Unlock()

	retried, err := mgr.RetryFailed(context.Background(), initial.JobID)
	if err != nil {
		t.Fatalf("RetryFailed: %v", err)
	}

	if calls["ok.com"] != 1 {
		t.Errorf("ok.com was called %d times, want 1 (must not be retried)", calls["ok.com"])
	}
	if calls["flaky.com"] != 2 {
		t.Errorf("flaky.com was called %d times, want 2", calls["flaky.com"])
	}
	if calls["unauthorized.com"] != 0 {
		t.Errorf("unauthorized.com was called %d times, want 0", calls["unauthorized.com"])
	}

	if retried.Succeeded != 2 || retried.Failed != 0 || retried.Rejected != 1 {
		t.Fatalf("unexpected retried summary: %+v", retried)
	}
	if retried.Status != BulkJobStatusPartialFailure {
		t.Fatalf("retried status = %q, want %q (due to rejected item)", retried.Status, BulkJobStatusPartialFailure)
	}

	for _, item := range retried.Items {
		switch item.Domain {
		case "ok.com":
			if item.Attempt != 1 || item.Status != BulkItemStatusSucceeded {
				t.Errorf("unexpected ok.com item: %+v", item)
			}
		case "flaky.com":
			if item.Attempt != 2 || item.Status != BulkItemStatusSucceeded || item.Error != "" {
				t.Errorf("unexpected flaky.com item: %+v", item)
			}
		case "unauthorized.com":
			if item.Attempt != 0 || item.Status != BulkItemStatusRejected {
				t.Errorf("unexpected unauthorized.com item: %+v", item)
			}
		}
	}
}

func TestStreamTaskLogsSinceBoundedAndRedacted(t *testing.T) {
	mgr := NewBulkManager()
	taskID := "task_stream_test"

	totalLines := DefaultLogSliceLimit + 25
	for i := 0; i < totalLines; i++ {
		msg := fmt.Sprintf("line %d: connecting with token=supersecret123 password=\"my-pass\" https://admin:topsecret@git.example.com/repo.git Authorization: Bearer eyJhbGciOiJIUzI1NiJ9", i)
		mgr.RecordTaskLog(taskID, "info", msg)
	}

	first, err := mgr.StreamTaskLogsSince(taskID, 0)
	if err != nil {
		t.Fatalf("StreamTaskLogsSince(0): %v", err)
	}
	if len(first.Logs) != DefaultLogSliceLimit {
		t.Fatalf("first slice len = %d, want %d", len(first.Logs), DefaultLogSliceLimit)
	}
	if !first.Truncated {
		t.Errorf("expected first slice Truncated = true")
	}
	if first.NextOffset != DefaultLogSliceLimit {
		t.Errorf("first NextOffset = %d, want %d", first.NextOffset, DefaultLogSliceLimit)
	}

	for _, entry := range first.Logs {
		for _, leaked := range []string{"supersecret123", "my-pass", "topsecret", "eyJhbGciOiJIUzI1NiJ9"} {
			if strings.Contains(entry.Message, leaked) {
				t.Fatalf("log line leaked secret %q: %s", leaked, entry.Message)
			}
		}
		if !strings.Contains(entry.Message, "[REDACTED]") {
			t.Fatalf("expected [REDACTED] placeholder in %q", entry.Message)
		}
	}

	second, err := mgr.StreamTaskLogsSince(taskID, first.NextOffset)
	if err != nil {
		t.Fatalf("StreamTaskLogsSince(next): %v", err)
	}
	if len(second.Logs) != 25 {
		t.Fatalf("second slice len = %d, want 25", len(second.Logs))
	}
	if second.Truncated {
		t.Errorf("expected second slice Truncated = false")
	}
	if second.NextOffset != totalLines {
		t.Errorf("second NextOffset = %d, want %d", second.NextOffset, totalLines)
	}

	empty, err := mgr.StreamTaskLogsSince(taskID, second.NextOffset)
	if err != nil {
		t.Fatalf("StreamTaskLogsSince(end): %v", err)
	}
	if len(empty.Logs) != 0 || empty.NextOffset != totalLines || empty.Truncated {
		t.Fatalf("unexpected empty tail slice: %+v", empty)
	}
}
