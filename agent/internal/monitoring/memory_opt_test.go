package monitoring

import (
	"context"
	"strings"
	"testing"

	"clouddeck/agent/internal/config"
)

func TestMemoryOptDryRunAndCgroupCommand(t *testing.T) {
	svc := New(config.Config{StateDir: t.TempDir(), DryRun: true}, nil, nil, nil, nil)
	ctx := context.Background()

	st := svc.GetMemoryOptStatus(ctx)
	if !st.CgroupV2 || !st.ZramEnabled || st.Swappiness != 60 {
		t.Fatalf("unexpected dry-run memory opt status: %+v", st)
	}

	res, err := svc.ApplyMemoryOpt(ctx, MemoryOptRequest{
		Action:     "swappiness",
		Swappiness: 90,
	})
	if err != nil {
		t.Fatalf("ApplyMemoryOpt swappiness: %v", err)
	}
	if !res.Success || res.Status.Swappiness != 90 {
		t.Fatalf("expected swappiness 90, got: %+v", res)
	}

	cgRes, err := svc.ApplyMemoryOpt(ctx, MemoryOptRequest{
		Action:        "cgroup_limit",
		ServiceName:   "codebase-memory-mcp",
		MemoryHigh:    "128M",
		MemoryMax:     "256M",
		MemorySwapMax: "2G",
	})
	if err != nil {
		t.Fatalf("ApplyMemoryOpt cgroup_limit: %v", err)
	}
	if !strings.Contains(cgRes.Command, "MemoryHigh=128M") || !strings.Contains(cgRes.Command, "MemorySwapMax=2G") {
		t.Fatalf("unexpected cgroup command: %q", cgRes.Command)
	}
}
