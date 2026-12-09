package dbstudio

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"strings"
	"testing"

	"clouddeck/agent/internal/config"
)

func TestFormatSQLValue(t *testing.T) {
	cases := []struct {
		name   string
		engine Engine
		val    any
		want   string
	}{
		{"nil", EngineMySQL, nil, "NULL"},
		{"bool_true", EnginePostgres, true, "TRUE"},
		{"bool_false", EngineMySQL, false, "FALSE"},
		{"int", EngineMySQL, 42, "42"},
		{"float_int", EnginePostgres, float64(100), "100"},
		{"float_dec", EnginePostgres, 3.14, "3.14"},
		{"mysql_str", EngineMySQL, `a'b\c`, `'a''b\\c'`},
		{"pg_str", EnginePostgres, `a'b\c`, `'a''b\c'`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := formatSQLValue(tc.engine, tc.val)
			if err != nil {
				t.Fatalf("formatSQLValue error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestBuildWhereClause(t *testing.T) {
	got, err := buildWhereClause(EnginePostgres, map[string]any{
		"id":      float64(7),
		"deleted": nil,
		"name":    "alice",
	})
	if err != nil {
		t.Fatalf("buildWhereClause error: %v", err)
	}
	want := `"deleted" IS NULL AND "id" = 7 AND "name" = 'alice'`
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}

	if _, err := buildWhereClause(EngineMySQL, map[string]any{}); err == nil {
		t.Fatal("expected error for empty where")
	}
	if _, err := buildWhereClause(EngineMySQL, map[string]any{"bad;col": 1}); err == nil {
		t.Fatal("expected error for invalid column identifier")
	}
}

func TestRowMutationValidation(t *testing.T) {
	svc := New(config.Config{})
	ctx := context.Background()

	if _, err := svc.InsertRow(ctx, "sqlite", "db", "tbl", "", map[string]any{"a": 1}); err == nil {
		t.Fatal("expected invalid_engine error")
	}
	if _, err := svc.InsertRow(ctx, "mysql", "db", "tbl", "", map[string]any{}); err == nil {
		t.Fatal("expected empty_values error")
	}
	if _, err := svc.UpdateRow(ctx, "mysql", "db", "tbl", "", map[string]any{}, map[string]any{"a": 1}); err == nil {
		t.Fatal("expected empty_where error")
	}
	if _, err := svc.UpdateRow(ctx, "mysql", "db", "tbl", "", map[string]any{"id": 1}, map[string]any{}); err == nil {
		t.Fatal("expected empty_updates error")
	}
	if _, err := svc.DeleteRow(ctx, "postgres", "db", "tbl", "", map[string]any{}); err == nil {
		t.Fatal("expected empty_where error")
	}
}

func TestSplitRedisCommand(t *testing.T) {
	args, err := splitRedisCommand(`SET "my key" 'hello world' EX 60`)
	if err != nil {
		t.Fatalf("splitRedisCommand error: %v", err)
	}
	want := []string{"SET", "my key", "hello world", "EX", "60"}
	if len(args) != len(want) {
		t.Fatalf("got %v, want %v", args, want)
	}
	for i := range want {
		if args[i] != want[i] {
			t.Fatalf("arg[%d] = %q, want %q", i, args[i], want[i])
		}
	}

	if _, err := splitRedisCommand(`SET "unterminated`); err == nil {
		t.Fatal("expected error for unterminated quote")
	}
}

func startMockRedisServer(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				br := bufio.NewReader(c)
				for {
					val, err := readRESPValue(br)
					if err != nil {
						return
					}
					arr, ok := val.([]any)
					if !ok || len(arr) == 0 {
						_, _ = c.Write([]byte("-ERR invalid command\r\n"))
						continue
					}
					cmd := strings.ToUpper(fmt.Sprint(arr[0]))
					switch cmd {
					case "PING":
						_, _ = c.Write([]byte("+PONG\r\n"))
					case "SCAN":
						_, _ = c.Write([]byte("*2\r\n$1\r\n0\r\n*2\r\n$7\r\nsess:12\r\n$7\r\ncounter\r\n"))
					case "TYPE":
						if fmt.Sprint(arr[1]) == "counter" {
							_, _ = c.Write([]byte("+string\r\n"))
						} else {
							_, _ = c.Write([]byte("+hash\r\n"))
						}
					case "TTL":
						if fmt.Sprint(arr[1]) == "counter" {
							_, _ = c.Write([]byte(":-1\r\n"))
						} else {
							_, _ = c.Write([]byte(":3600\r\n"))
						}
					case "GET":
						_, _ = c.Write([]byte("$2\r\n42\r\n"))
					case "DEL":
						_, _ = c.Write([]byte(":1\r\n"))
					default:
						_, _ = c.Write([]byte("-ERR unknown command\r\n"))
					}
				}
			}(conn)
		}
	}()

	return ln.Addr().String()
}

func TestRedisListAndExec(t *testing.T) {
	addr := startMockRedisServer(t)
	svc := New(config.Config{})
	svc.redisAddr = addr

	ctx := context.Background()
	keys, err := svc.ListRedisKeys(ctx, "*", 50)
	if err != nil {
		t.Fatalf("ListRedisKeys error: %v", err)
	}
	if len(keys) != 2 {
		t.Fatalf("expected 2 keys, got %d", len(keys))
	}
	if keys[0].Key != "sess:12" || keys[0].Type != "hash" || keys[0].TTL != 3600 {
		t.Fatalf("unexpected key[0]: %+v", keys[0])
	}
	if keys[1].Key != "counter" || keys[1].Type != "string" || keys[1].TTL != -1 || keys[1].Value != "42" {
		t.Fatalf("unexpected key[1]: %+v", keys[1])
	}

	res, err := svc.ExecRedisCommand(ctx, "PING")
	if err != nil {
		t.Fatalf("ExecRedisCommand PING error: %v", err)
	}
	if res.Output != "PONG" || res.Type != "string" {
		t.Fatalf("unexpected PING result: %+v", res)
	}

	resDel, err := svc.ExecRedisCommand(ctx, "DEL counter")
	if err != nil {
		t.Fatalf("ExecRedisCommand DEL error: %v", err)
	}
	if resDel.Output != "(integer) 1" || resDel.Type != "integer" {
		t.Fatalf("unexpected DEL result: %+v", resDel)
	}

	if _, err := svc.ExecRedisCommand(ctx, "BADCMD"); err == nil {
		t.Fatal("expected error for unknown Redis command")
	}
	if _, err := svc.ExecRedisCommand(ctx, "   "); err == nil {
		t.Fatal("expected error for empty Redis command")
	}
}
