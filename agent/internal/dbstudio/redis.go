package dbstudio

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
)

const (
	defaultRedisTCPAddr = "127.0.0.1:6379"
	redisDialTimeout    = 3 * time.Second
	redisOpTimeout      = 10 * time.Second
	defaultRedisLimit   = 100
	maxRedisLimit       = 500
)

var redisUnixSockets = []string{
	"/var/run/redis/redis-server.sock",
	"/run/redis/redis-server.sock",
	"/tmp/redis.sock",
}

// RedisKeyInfo describes a Redis key with its type and TTL.
type RedisKeyInfo struct {
	Key   string `json:"key"`
	Type  string `json:"type"`
	TTL   int64  `json:"ttl"`
	Value string `json:"value,omitempty"`
}

// RedisExecResult is returned by ExecRedisCommand.
type RedisExecResult struct {
	Command    string `json:"command"`
	Result     any    `json:"result"`
	Output     string `json:"output"`
	Type       string `json:"type"`
	DurationMs int64  `json:"durationMs"`
}

// ListRedisKeys scans Redis keys matching pattern up to limit and returns their type and TTL.
func (s *Service) ListRedisKeys(ctx context.Context, pattern string, limit int) ([]RedisKeyInfo, error) {
	pattern = strings.TrimSpace(pattern)
	if pattern == "" {
		pattern = "*"
	}
	if limit <= 0 {
		limit = defaultRedisLimit
	}
	if limit > maxRedisLimit {
		limit = maxRedisLimit
	}

	conn, br, err := s.dialRedis(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	keys := make([]string, 0, min(limit, 64))
	seen := make(map[string]struct{})
	cursor := "0"
	scanCount := max(limit, 100)

	for {
		val, err := doRedisCmd(conn, br, "SCAN", cursor, "MATCH", pattern, "COUNT", strconv.Itoa(scanCount))
		if err != nil {
			return nil, err
		}
		arr, ok := val.([]any)
		if !ok || len(arr) < 2 {
			break
		}
		nextCursor := fmt.Sprint(arr[0])
		batch, _ := arr[1].([]any)
		for _, item := range batch {
			k := fmt.Sprint(item)
			if _, exists := seen[k]; exists {
				continue
			}
			seen[k] = struct{}{}
			keys = append(keys, k)
			if len(keys) >= limit {
				break
			}
		}
		if len(keys) >= limit || nextCursor == "0" || nextCursor == "" {
			break
		}
		cursor = nextCursor
	}

	out := make([]RedisKeyInfo, 0, len(keys))
	for _, k := range keys {
		keyType := "unknown"
		if t, err := doRedisCmd(conn, br, "TYPE", k); err == nil && t != nil {
			keyType = fmt.Sprint(t)
		}
		var ttl int64 = -1
		if t, err := doRedisCmd(conn, br, "TTL", k); err == nil {
			if n, ok := t.(int64); ok {
				ttl = n
			}
		}
		info := RedisKeyInfo{
			Key:  k,
			Type: keyType,
			TTL:  ttl,
		}
		if keyType == "string" {
			if v, err := doRedisCmd(conn, br, "GET", k); err == nil && v != nil {
				strVal := fmt.Sprint(v)
				if len(strVal) > 256 {
					strVal = strVal[:256] + "..."
				}
				info.Value = strVal
			}
		}
		out = append(out, info)
	}
	return out, nil
}

// ExecRedisCommand parses and executes a Redis command over TCP/unix socket.
func (s *Service) ExecRedisCommand(ctx context.Context, command string) (RedisExecResult, error) {
	args, err := splitRedisCommand(command)
	if err != nil {
		return RedisExecResult{}, apierr.BadRequest("invalid_command", err.Error())
	}
	if len(args) == 0 {
		return RedisExecResult{}, apierr.BadRequest("empty_command", "Redis command must not be empty")
	}

	conn, br, err := s.dialRedis(ctx)
	if err != nil {
		return RedisExecResult{}, err
	}
	defer conn.Close()

	start := time.Now()
	val, err := doRedisCmd(conn, br, args...)
	elapsedMs := time.Since(start).Milliseconds()
	if err != nil {
		return RedisExecResult{}, err
	}

	return RedisExecResult{
		Command:    strings.TrimSpace(command),
		Result:     val,
		Output:     formatRESPOutput(val),
		Type:       respValueType(val),
		DurationMs: elapsedMs,
	}, nil
}

func (s *Service) dialRedis(ctx context.Context) (net.Conn, *bufio.Reader, error) {
	dialer := net.Dialer{Timeout: redisDialTimeout}
	tcpAddr := strings.TrimSpace(s.redisAddr)
	if tcpAddr == "" {
		tcpAddr = defaultRedisTCPAddr
	}

	conn, err := dialer.DialContext(ctx, "tcp", tcpAddr)
	if err != nil && s.redisAddr == "" {
		for _, sock := range redisUnixSockets {
			if c, uerr := dialer.DialContext(ctx, "unix", sock); uerr == nil {
				conn = c
				err = nil
				break
			}
		}
	}
	if err != nil {
		return nil, nil, apierr.New(http.StatusServiceUnavailable, "redis_unavailable",
			fmt.Sprintf("cannot connect to Redis (%s): %v", tcpAddr, err))
	}
	_ = conn.SetDeadline(time.Now().Add(redisOpTimeout))
	return conn, bufio.NewReader(conn), nil
}

func doRedisCmd(conn net.Conn, br *bufio.Reader, args ...string) (any, error) {
	if _, err := conn.Write(encodeRESPArray(args)); err != nil {
		return nil, apierr.New(http.StatusServiceUnavailable, "redis_error", "failed to write to Redis: "+err.Error())
	}
	val, err := readRESPValue(br)
	if err != nil {
		var rErr redisProtoError
		if errors.As(err, &rErr) {
			return nil, apierr.BadRequest("redis_error", rErr.msg)
		}
		return nil, apierr.New(http.StatusBadGateway, "redis_error", "failed to read from Redis: "+err.Error())
	}
	return val, nil
}

type redisProtoError struct {
	msg string
}

func (e redisProtoError) Error() string { return e.msg }

func encodeRESPArray(args []string) []byte {
	var b strings.Builder
	b.WriteString("*")
	b.WriteString(strconv.Itoa(len(args)))
	b.WriteString("\r\n")
	for _, arg := range args {
		b.WriteString("$")
		b.WriteString(strconv.Itoa(len(arg)))
		b.WriteString("\r\n")
		b.WriteString(arg)
		b.WriteString("\r\n")
	}
	return []byte(b.String())
}

func readRESPValue(br *bufio.Reader) (any, error) {
	line, err := br.ReadString('\n')
	if err != nil {
		return nil, err
	}
	line = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
	if line == "" {
		return nil, io.ErrUnexpectedEOF
	}

	prefix := line[0]
	payload := line[1:]

	switch prefix {
	case '+':
		return payload, nil
	case '-':
		return nil, redisProtoError{msg: payload}
	case ':':
		n, err := strconv.ParseInt(payload, 10, 64)
		if err != nil {
			return nil, err
		}
		return n, nil
	case '$':
		n, err := strconv.Atoi(payload)
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		buf := make([]byte, n+2)
		if _, err := io.ReadFull(br, buf); err != nil {
			return nil, err
		}
		return string(buf[:n]), nil
	case '*':
		n, err := strconv.Atoi(payload)
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		arr := make([]any, 0, n)
		for i := 0; i < n; i++ {
			item, err := readRESPValue(br)
			if err != nil {
				return nil, err
			}
			arr = append(arr, item)
		}
		return arr, nil
	default:
		return line, nil
	}
}

func splitRedisCommand(input string) ([]string, error) {
	var args []string
	var cur strings.Builder
	inToken := false
	var quote rune

	runes := []rune(input)
	for i := 0; i < len(runes); i++ {
		r := runes[i]
		if quote != 0 {
			if r == '\\' && quote == '"' && i+1 < len(runes) {
				i++
				switch runes[i] {
				case 'n':
					cur.WriteByte('\n')
				case 'r':
					cur.WriteByte('\r')
				case 't':
					cur.WriteByte('\t')
				default:
					cur.WriteRune(runes[i])
				}
				continue
			}
			if r == quote {
				quote = 0
				continue
			}
			cur.WriteRune(r)
			continue
		}

		switch r {
		case ' ', '\t', '\r', '\n':
			if inToken {
				args = append(args, cur.String())
				cur.Reset()
				inToken = false
			}
		case '"', '\'':
			quote = r
			inToken = true
		default:
			cur.WriteRune(r)
			inToken = true
		}
	}
	if quote != 0 {
		return nil, errors.New("unterminated quoted string in command")
	}
	if inToken {
		args = append(args, cur.String())
	}
	return args, nil
}

func respValueType(val any) string {
	if val == nil {
		return "nil"
	}
	switch val.(type) {
	case int64:
		return "integer"
	case []any:
		return "array"
	default:
		return "string"
	}
}

func formatRESPOutput(val any) string {
	if val == nil {
		return "(nil)"
	}
	switch v := val.(type) {
	case int64:
		return fmt.Sprintf("(integer) %d", v)
	case string:
		return v
	case []any:
		if len(v) == 0 {
			return "(empty array)"
		}
		lines := make([]string, 0, len(v))
		for i, item := range v {
			lines = append(lines, fmt.Sprintf("%d) %s", i+1, formatRESPOutput(item)))
		}
		return strings.Join(lines, "\n")
	default:
		return fmt.Sprint(v)
	}
}
