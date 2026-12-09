// Package dbstudio provides a unified SQL query, schema inspection, and data
// browser backend for both MySQL/MariaDB and PostgreSQL databases.
package dbstudio

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
)

const (
	queryTimeout = 30 * time.Second
	maxQueryRows = 500
)

var identRe = regexp.MustCompile(`^[A-Za-z0-9_.$ -]{1,128}$`)

// Engine identifies a supported SQL engine.
type Engine string

const (
	EngineMySQL    Engine = "mysql"
	EnginePostgres Engine = "postgres"
)

// TableInfo summarizes a table or view in a database.
type TableInfo struct {
	Name      string `json:"name"`
	Schema    string `json:"schema,omitempty"`
	Type      string `json:"type"`
	Rows      int64  `json:"rows"`
	SizeBytes int64  `json:"sizeBytes"`
	Collation string `json:"collation,omitempty"`
}

// ColumnInfo describes a table column.
type ColumnInfo struct {
	Name         string  `json:"name"`
	Type         string  `json:"type"`
	Nullable     bool    `json:"nullable"`
	DefaultValue *string `json:"defaultValue"`
	Key          string  `json:"key,omitempty"`
	Extra        string  `json:"extra,omitempty"`
}

// IndexInfo describes a table index.
type IndexInfo struct {
	Name    string `json:"name"`
	Columns string `json:"columns"`
	Unique  bool   `json:"unique"`
	Primary bool   `json:"primary"`
	Type    string `json:"type,omitempty"`
}

// TableSchema holds columns and indexes for one table.
type TableSchema struct {
	Table   string       `json:"table"`
	Schema  string       `json:"schema,omitempty"`
	Columns []ColumnInfo `json:"columns"`
	Indexes []IndexInfo  `json:"indexes"`
}

// ColumnDef describes a column definition for DDL operations (CREATE TABLE / ADD COLUMN).
type ColumnDef struct {
	Name          string  `json:"name"`
	Type          string  `json:"type"`
	Nullable      bool    `json:"nullable"`
	DefaultValue  *string `json:"defaultValue,omitempty"`
	PrimaryKey    bool    `json:"primaryKey,omitempty"`
	AutoIncrement bool    `json:"autoIncrement,omitempty"`
}

// QueryResult is returned by BrowseRows and ExecuteQuery.
type QueryResult struct {
	Columns    []string    `json:"columns"`
	Rows       [][]*string `json:"rows"`
	RowCount   int         `json:"rowCount"`
	TotalCount *int64      `json:"totalCount,omitempty"`
	Message    string      `json:"message,omitempty"`
	DurationMs int64       `json:"durationMs"`
	Truncated  bool        `json:"truncated,omitempty"`
}

// Service runs Database Studio operations against MySQL/MariaDB, PostgreSQL, and Redis.
type Service struct {
	cfg       config.Config
	redisAddr string
}

// New creates a Database Studio service.
func New(cfg config.Config) *Service {
	return &Service{cfg: cfg}
}

func validateEngine(raw string) (Engine, error) {
	switch Engine(strings.ToLower(strings.TrimSpace(raw))) {
	case EngineMySQL:
		return EngineMySQL, nil
	case EnginePostgres:
		return EnginePostgres, nil
	default:
		return "", apierr.BadRequest("invalid_engine", "engine must be 'mysql' or 'postgres'")
	}
}

func validateIdent(kind, raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" || !identRe.MatchString(v) {
		return "", apierr.BadRequest("invalid_"+kind, fmt.Sprintf("invalid %s identifier", kind))
	}
	return v, nil
}

func quoteMySQLIdent(s string) string {
	return "`" + strings.ReplaceAll(s, "`", "``") + "`"
}

func quotePGIdent(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

func escapeSQLString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `'`, `''`)
	return s
}

func escapePGString(s string) string {
	return strings.ReplaceAll(s, `'`, `''`)
}

func quoteIdentForEngine(engine Engine, ident string) string {
	if engine == EngineMySQL {
		return quoteMySQLIdent(ident)
	}
	return quotePGIdent(ident)
}

func resolveTargetRef(engine Engine, table, rawSchema string) (string, error) {
	if engine == EngineMySQL {
		return quoteMySQLIdent(table), nil
	}
	schema := strings.TrimSpace(rawSchema)
	if schema == "" {
		schema = "public"
	} else {
		var err error
		schema, err = validateIdent("schema", schema)
		if err != nil {
			return "", err
		}
	}
	return quotePGIdent(schema) + "." + quotePGIdent(table), nil
}

func formatSQLValue(engine Engine, val any) (string, error) {
	if val == nil {
		return "NULL", nil
	}
	switch v := val.(type) {
	case bool:
		if v {
			return "TRUE", nil
		}
		return "FALSE", nil
	case int:
		return strconv.Itoa(v), nil
	case int8:
		return strconv.FormatInt(int64(v), 10), nil
	case int16:
		return strconv.FormatInt(int64(v), 10), nil
	case int32:
		return strconv.FormatInt(int64(v), 10), nil
	case int64:
		return strconv.FormatInt(v, 10), nil
	case uint:
		return strconv.FormatUint(uint64(v), 10), nil
	case uint8:
		return strconv.FormatUint(uint64(v), 10), nil
	case uint16:
		return strconv.FormatUint(uint64(v), 10), nil
	case uint32:
		return strconv.FormatUint(uint64(v), 10), nil
	case uint64:
		return strconv.FormatUint(v, 10), nil
	case float32:
		f := float64(v)
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return "", apierr.BadRequest("invalid_value", "numeric value must be finite")
		}
		return strconv.FormatFloat(f, 'f', -1, 32), nil
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return "", apierr.BadRequest("invalid_value", "numeric value must be finite")
		}
		if v >= -9223372036854775808 && v <= 9223372036854775807 && v == float64(int64(v)) {
			return strconv.FormatInt(int64(v), 10), nil
		}
		return strconv.FormatFloat(v, 'f', -1, 64), nil
	case json.Number:
		if _, err := v.Int64(); err == nil {
			return v.String(), nil
		}
		f, err := v.Float64()
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return "", apierr.BadRequest("invalid_value", "invalid numeric value")
		}
		return v.String(), nil
	case string:
		if engine == EngineMySQL {
			return "'" + escapeSQLString(v) + "'", nil
		}
		return "'" + escapePGString(v) + "'", nil
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return "", apierr.BadRequest("invalid_value", fmt.Sprintf("unsupported value: %v", err))
		}
		s := string(b)
		if engine == EngineMySQL {
			return "'" + escapeSQLString(s) + "'", nil
		}
		return "'" + escapePGString(s) + "'", nil
	}
}

func sortedMapKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func buildWhereClause(engine Engine, where map[string]any) (string, error) {
	if len(where) == 0 {
		return "", apierr.BadRequest("empty_where", "where condition is required")
	}
	keys := sortedMapKeys(where)
	parts := make([]string, 0, len(keys))
	for _, rawCol := range keys {
		col, err := validateIdent("column", rawCol)
		if err != nil {
			return "", err
		}
		qCol := quoteIdentForEngine(engine, col)
		val := where[rawCol]
		if val == nil {
			parts = append(parts, qCol+" IS NULL")
			continue
		}
		lit, err := formatSQLValue(engine, val)
		if err != nil {
			return "", err
		}
		parts = append(parts, qCol+" = "+lit)
	}
	return strings.Join(parts, " AND "), nil
}

// ListTables returns tables and views for the given database.
func (s *Service) ListTables(ctx context.Context, rawEngine, rawDB string) ([]TableInfo, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return nil, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return nil, err
	}

	if engine == EngineMySQL {
		sql := fmt.Sprintf(
			`SELECT TABLE_NAME, TABLE_TYPE, COALESCE(TABLE_ROWS, 0), COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0), COALESCE(TABLE_COLLATION, '') `+
				`FROM information_schema.TABLES WHERE TABLE_SCHEMA = '%s' ORDER BY TABLE_NAME;`,
			escapeSQLString(db),
		)
		res, err := s.execMySQL(ctx, db, sql, false)
		if err != nil {
			return nil, err
		}
		tables := make([]TableInfo, 0, len(res.Rows))
		for _, row := range res.Rows {
			if len(row) < 5 {
				continue
			}
			rowsCount, _ := strconv.ParseInt(deref(row[2]), 10, 64)
			sizeBytes, _ := strconv.ParseInt(deref(row[3]), 10, 64)
			tables = append(tables, TableInfo{
				Name:      deref(row[0]),
				Type:      deref(row[1]),
				Rows:      rowsCount,
				SizeBytes: sizeBytes,
				Collation: deref(row[4]),
			})
		}
		return tables, nil
	}

	sql := `SELECT c.relname AS name, n.nspname AS schema, ` +
		`CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'BASE TABLE' END AS type, ` +
		`COALESCE(NULLIF(c.reltuples, -1), 0)::bigint AS rows, ` +
		`COALESCE(pg_total_relation_size(c.oid), 0)::bigint AS size_bytes ` +
		`FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace ` +
		`WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema') ` +
		`ORDER BY n.nspname, c.relname;`
	res, err := s.execPostgres(ctx, db, sql)
	if err != nil {
		return nil, err
	}
	tables := make([]TableInfo, 0, len(res.Rows))
	for _, row := range res.Rows {
		if len(row) < 5 {
			continue
		}
		rowsCount, _ := strconv.ParseInt(deref(row[3]), 10, 64)
		sizeBytes, _ := strconv.ParseInt(deref(row[4]), 10, 64)
		tables = append(tables, TableInfo{
			Name:      deref(row[0]),
			Schema:    deref(row[1]),
			Type:      deref(row[2]),
			Rows:      rowsCount,
			SizeBytes: sizeBytes,
		})
	}
	return tables, nil
}

// GetTableSchema returns columns and indexes for a table.
func (s *Service) GetTableSchema(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string) (TableSchema, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return TableSchema{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return TableSchema{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return TableSchema{}, err
	}

	if engine == EngineMySQL {
		colSQL := fmt.Sprintf(
			`SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY, EXTRA `+
				`FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '%s' AND TABLE_NAME = '%s' `+
				`ORDER BY ORDINAL_POSITION;`,
			escapeSQLString(db),
			escapeSQLString(table),
		)
		colRes, err := s.execMySQL(ctx, db, colSQL, false)
		if err != nil {
			return TableSchema{}, err
		}
		cols := make([]ColumnInfo, 0, len(colRes.Rows))
		for _, row := range colRes.Rows {
			if len(row) < 6 {
				continue
			}
			cols = append(cols, ColumnInfo{
				Name:         deref(row[0]),
				Type:         deref(row[1]),
				Nullable:     strings.EqualFold(deref(row[2]), "YES"),
				DefaultValue: row[3],
				Key:          deref(row[4]),
				Extra:        deref(row[5]),
			})
		}

		idxSQL := fmt.Sprintf(
			`SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ', '), MIN(NON_UNIQUE), MAX(INDEX_TYPE) `+
				`FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '%s' AND TABLE_NAME = '%s' `+
				`GROUP BY INDEX_NAME ORDER BY INDEX_NAME;`,
			escapeSQLString(db),
			escapeSQLString(table),
		)
		idxRes, err := s.execMySQL(ctx, db, idxSQL, false)
		if err != nil {
			return TableSchema{}, err
		}
		idxs := make([]IndexInfo, 0, len(idxRes.Rows))
		for _, row := range idxRes.Rows {
			if len(row) < 4 {
				continue
			}
			name := deref(row[0])
			idxs = append(idxs, IndexInfo{
				Name:    name,
				Columns: deref(row[1]),
				Unique:  deref(row[2]) == "0",
				Primary: strings.EqualFold(name, "PRIMARY"),
				Type:    deref(row[3]),
			})
		}
		return TableSchema{Table: table, Columns: cols, Indexes: idxs}, nil
	}

	schema := strings.TrimSpace(rawSchema)
	if schema == "" {
		schema = "public"
	} else {
		schema, err = validateIdent("schema", schema)
		if err != nil {
			return TableSchema{}, err
		}
	}

	colSQL := fmt.Sprintf(
		`SELECT a.attname AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, `+
			`CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable, `+
			`pg_get_expr(d.adbin, d.adrelid) AS default_val, `+
			`CASE WHEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey)) THEN 'PRI' `+
			`WHEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique AND a.attnum = ANY(i.indkey)) THEN 'UNI' ELSE '' END AS key `+
			`FROM pg_attribute a `+
			`JOIN pg_class c ON c.oid = a.attrelid `+
			`JOIN pg_namespace n ON n.oid = c.relnamespace `+
			`LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum `+
			`WHERE n.nspname = '%s' AND c.relname = '%s' AND a.attnum > 0 AND NOT a.attisdropped `+
			`ORDER BY a.attnum;`,
		escapeSQLString(schema),
		escapeSQLString(table),
	)
	colRes, err := s.execPostgres(ctx, db, colSQL)
	if err != nil {
		return TableSchema{}, err
	}
	cols := make([]ColumnInfo, 0, len(colRes.Rows))
	for _, row := range colRes.Rows {
		if len(row) < 5 {
			continue
		}
		cols = append(cols, ColumnInfo{
			Name:         deref(row[0]),
			Type:         deref(row[1]),
			Nullable:     strings.EqualFold(deref(row[2]), "YES"),
			DefaultValue: row[3],
			Key:          deref(row[4]),
		})
	}

	idxSQL := fmt.Sprintf(
		`SELECT idx.relname AS name, `+
			`array_to_string(ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum ORDER BY k.ord), ', ') AS columns, `+
			`i.indisunique::text, i.indisprimary::text, am.amname AS type `+
			`FROM pg_index i `+
			`JOIN pg_class t ON t.oid = i.indrelid `+
			`JOIN pg_namespace n ON n.oid = t.relnamespace `+
			`JOIN pg_class idx ON idx.oid = i.indexrelid `+
			`JOIN pg_am am ON am.oid = idx.relam `+
			`WHERE n.nspname = '%s' AND t.relname = '%s' ORDER BY idx.relname;`,
		escapeSQLString(schema),
		escapeSQLString(table),
	)
	idxRes, err := s.execPostgres(ctx, db, idxSQL)
	if err != nil {
		return TableSchema{}, err
	}
	idxs := make([]IndexInfo, 0, len(idxRes.Rows))
	for _, row := range idxRes.Rows {
		if len(row) < 5 {
			continue
		}
		idxs = append(idxs, IndexInfo{
			Name:    deref(row[0]),
			Columns: deref(row[1]),
			Unique:  deref(row[2]) == "true" || deref(row[2]) == "t",
			Primary: deref(row[3]) == "true" || deref(row[3]) == "t",
			Type:    deref(row[4]),
		})
	}

	return TableSchema{Table: table, Schema: schema, Columns: cols, Indexes: idxs}, nil
}

// BrowseRows returns paginated rows from a table with optional sorting and text search.
func (s *Service) BrowseRows(
	ctx context.Context,
	rawEngine, rawDB, rawTable, rawSchema string,
	page, limit int,
	sortCol, sortDir, search string,
) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	offset := (page - 1) * limit

	dir := "ASC"
	if strings.EqualFold(strings.TrimSpace(sortDir), "DESC") {
		dir = "DESC"
	}

	var orderClause string
	if strings.TrimSpace(sortCol) != "" {
		col, err := validateIdent("column", sortCol)
		if err != nil {
			return QueryResult{}, err
		}
		if engine == EngineMySQL {
			orderClause = fmt.Sprintf(" ORDER BY %s %s", quoteMySQLIdent(col), dir)
		} else {
			orderClause = fmt.Sprintf(" ORDER BY %s %s", quotePGIdent(col), dir)
		}
	}

	schemaInfo, err := s.GetTableSchema(ctx, rawEngine, rawDB, rawTable, rawSchema)
	if err != nil {
		return QueryResult{}, err
	}

	whereClause := ""
	trimmedSearch := strings.TrimSpace(search)
	if trimmedSearch != "" && len(schemaInfo.Columns) > 0 {
		escaped := escapeSQLString(trimmedSearch)
		parts := make([]string, 0, len(schemaInfo.Columns))
		for _, col := range schemaInfo.Columns {
			if engine == EngineMySQL {
				parts = append(parts, fmt.Sprintf("CAST(%s AS CHAR) LIKE '%%%s%%'", quoteMySQLIdent(col.Name), escaped))
			} else {
				parts = append(parts, fmt.Sprintf("CAST(%s AS TEXT) ILIKE '%%%s%%'", quotePGIdent(col.Name), escaped))
			}
		}
		whereClause = " WHERE (" + strings.Join(parts, " OR ") + ")"
	}

	var targetRef string
	if engine == EngineMySQL {
		targetRef = quoteMySQLIdent(table)
	} else {
		schema := strings.TrimSpace(rawSchema)
		if schema == "" {
			schema = "public"
		}
		targetRef = quotePGIdent(schema) + "." + quotePGIdent(table)
	}

	countSQL := fmt.Sprintf("SELECT COUNT(*) FROM %s%s;", targetRef, whereClause)
	dataSQL := fmt.Sprintf("SELECT * FROM %s%s%s LIMIT %d OFFSET %d;", targetRef, whereClause, orderClause, limit, offset)

	var countRes, dataRes QueryResult
	if engine == EngineMySQL {
		countRes, err = s.execMySQL(ctx, db, countSQL, false)
		if err != nil {
			return QueryResult{}, err
		}
		dataRes, err = s.execMySQL(ctx, db, dataSQL, true)
		if err != nil {
			return QueryResult{}, err
		}
	} else {
		countRes, err = s.execPostgres(ctx, db, countSQL)
		if err != nil {
			return QueryResult{}, err
		}
		dataRes, err = s.execPostgres(ctx, db, dataSQL)
		if err != nil {
			return QueryResult{}, err
		}
	}

	var total int64
	if len(countRes.Rows) > 0 && len(countRes.Rows[0]) > 0 {
		total, _ = strconv.ParseInt(deref(countRes.Rows[0][0]), 10, 64)
	}
	dataRes.TotalCount = &total
	if len(dataRes.Columns) == 0 && len(schemaInfo.Columns) > 0 {
		cols := make([]string, len(schemaInfo.Columns))
		for i, c := range schemaInfo.Columns {
			cols[i] = c.Name
		}
		dataRes.Columns = cols
	}
	return dataRes, nil
}

// ExecuteQuery runs an arbitrary SQL statement against the selected database.
func (s *Service) ExecuteQuery(ctx context.Context, rawEngine, rawDB, sql string) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	trimmed := strings.TrimSpace(sql)
	if trimmed == "" {
		return QueryResult{}, apierr.BadRequest("empty_sql", "SQL query must not be empty")
	}

	var res QueryResult
	if engine == EngineMySQL {
		res, err = s.execMySQL(ctx, db, trimmed, true)
	} else {
		res, err = s.execPostgres(ctx, db, trimmed)
	}
	if err != nil {
		return QueryResult{}, err
	}

	if len(res.Rows) > maxQueryRows {
		res.Rows = res.Rows[:maxQueryRows]
		res.RowCount = maxQueryRows
		res.Truncated = true
	}
	return res, nil
}

// InsertRow inserts a single row into the specified table.
func (s *Service) InsertRow(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string, values map[string]any) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	if len(values) == 0 {
		return QueryResult{}, apierr.BadRequest("empty_values", "at least one column value is required")
	}
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return QueryResult{}, err
	}

	keys := sortedMapKeys(values)
	cols := make([]string, 0, len(keys))
	vals := make([]string, 0, len(keys))
	for _, rawCol := range keys {
		col, err := validateIdent("column", rawCol)
		if err != nil {
			return QueryResult{}, err
		}
		lit, err := formatSQLValue(engine, values[rawCol])
		if err != nil {
			return QueryResult{}, err
		}
		cols = append(cols, quoteIdentForEngine(engine, col))
		vals = append(vals, lit)
	}

	sql := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s);", targetRef, strings.Join(cols, ", "), strings.Join(vals, ", "))
	if engine == EngineMySQL {
		return s.execMySQL(ctx, db, sql, false)
	}
	return s.execPostgres(ctx, db, sql)
}

// UpdateRow updates matching rows in the specified table.
func (s *Service) UpdateRow(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string, where map[string]any, updates map[string]any) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	if len(updates) == 0 {
		return QueryResult{}, apierr.BadRequest("empty_updates", "at least one column update is required")
	}
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return QueryResult{}, err
	}
	whereClause, err := buildWhereClause(engine, where)
	if err != nil {
		return QueryResult{}, err
	}

	keys := sortedMapKeys(updates)
	sets := make([]string, 0, len(keys))
	for _, rawCol := range keys {
		col, err := validateIdent("column", rawCol)
		if err != nil {
			return QueryResult{}, err
		}
		lit, err := formatSQLValue(engine, updates[rawCol])
		if err != nil {
			return QueryResult{}, err
		}
		sets = append(sets, quoteIdentForEngine(engine, col)+" = "+lit)
	}

	sql := fmt.Sprintf("UPDATE %s SET %s WHERE %s;", targetRef, strings.Join(sets, ", "), whereClause)
	if engine == EngineMySQL {
		return s.execMySQL(ctx, db, sql, false)
	}
	return s.execPostgres(ctx, db, sql)
}

// DeleteRow deletes matching rows from the specified table.
func (s *Service) DeleteRow(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string, where map[string]any) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return QueryResult{}, err
	}
	whereClause, err := buildWhereClause(engine, where)
	if err != nil {
		return QueryResult{}, err
	}

	sql := fmt.Sprintf("DELETE FROM %s WHERE %s;", targetRef, whereClause)
	if engine == EngineMySQL {
		return s.execMySQL(ctx, db, sql, false)
	}
	return s.execPostgres(ctx, db, sql)
}

var columnTypeRe = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_ (),]{0,63}$`)

func validateColumnType(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" || !columnTypeRe.MatchString(v) {
		return "", apierr.BadRequest("invalid_column_type", "invalid column type")
	}
	if strings.Contains(v, "--") || strings.Contains(v, "/*") || strings.Contains(v, "*/") {
		return "", apierr.BadRequest("invalid_column_type", "invalid column type")
	}
	depth := 0
	for _, r := range v {
		switch r {
		case '(':
			depth++
		case ')':
			depth--
			if depth < 0 {
				return "", apierr.BadRequest("invalid_column_type", "unbalanced parentheses in column type")
			}
		}
	}
	if depth != 0 {
		return "", apierr.BadRequest("invalid_column_type", "unbalanced parentheses in column type")
	}
	return v, nil
}

func formatDefaultValue(engine Engine, raw string) string {
	trimmed := strings.TrimSpace(raw)
	upper := strings.ToUpper(trimmed)
	switch upper {
	case "CURRENT_TIMESTAMP", "CURRENT_TIMESTAMP()", "NOW()", "NULL", "TRUE", "FALSE":
		return upper
	}
	if _, err := strconv.ParseInt(trimmed, 10, 64); err == nil {
		return trimmed
	}
	if _, err := strconv.ParseFloat(trimmed, 64); err == nil && !strings.ContainsAny(trimmed, "nNiI") {
		return trimmed
	}
	if engine == EngineMySQL {
		return "'" + escapeSQLString(raw) + "'"
	}
	return "'" + escapePGString(raw) + "'"
}

func buildColumnDefSQL(engine Engine, col ColumnDef) (string, string, error) {
	name, err := validateIdent("column", col.Name)
	if err != nil {
		return "", "", err
	}
	colType, err := validateColumnType(col.Type)
	if err != nil {
		return "", "", err
	}

	parts := []string{quoteIdentForEngine(engine, name), colType}
	if col.AutoIncrement {
		if engine == EngineMySQL {
			parts = append(parts, "AUTO_INCREMENT")
		} else {
			upperType := strings.ToUpper(colType)
			if upperType != "SERIAL" && upperType != "BIGSERIAL" && upperType != "SMALLSERIAL" {
				parts = append(parts, "GENERATED BY DEFAULT AS IDENTITY")
			}
		}
	}
	if !col.Nullable || col.PrimaryKey {
		parts = append(parts, "NOT NULL")
	}
	if col.DefaultValue != nil && strings.TrimSpace(*col.DefaultValue) != "" {
		parts = append(parts, "DEFAULT "+formatDefaultValue(engine, *col.DefaultValue))
	}
	return name, strings.Join(parts, " "), nil
}

func buildCreateTableSQL(engine Engine, table, rawSchema string, columns []ColumnDef) (string, error) {
	if len(columns) == 0 {
		return "", apierr.BadRequest("empty_columns", "at least one column is required")
	}
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return "", err
	}

	seen := make(map[string]struct{}, len(columns))
	colDefs := make([]string, 0, len(columns)+1)
	var pkCols []string
	for _, col := range columns {
		name, defSQL, err := buildColumnDefSQL(engine, col)
		if err != nil {
			return "", err
		}
		key := strings.ToLower(name)
		if _, dup := seen[key]; dup {
			return "", apierr.BadRequest("duplicate_column", fmt.Sprintf("duplicate column name %q", name))
		}
		seen[key] = struct{}{}
		colDefs = append(colDefs, defSQL)
		if col.PrimaryKey {
			pkCols = append(pkCols, quoteIdentForEngine(engine, name))
		}
	}
	if len(pkCols) > 0 {
		colDefs = append(colDefs, fmt.Sprintf("PRIMARY KEY (%s)", strings.Join(pkCols, ", ")))
	}
	return fmt.Sprintf("CREATE TABLE %s (%s);", targetRef, strings.Join(colDefs, ", ")), nil
}

func buildAddColumnSQL(engine Engine, table, rawSchema string, col ColumnDef) (string, error) {
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return "", err
	}
	_, defSQL, err := buildColumnDefSQL(engine, col)
	if err != nil {
		return "", err
	}
	if col.PrimaryKey {
		defSQL += " PRIMARY KEY"
	}
	return fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s;", targetRef, defSQL), nil
}

func buildDropColumnSQL(engine Engine, table, rawSchema, rawColumn string) (string, error) {
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return "", err
	}
	col, err := validateIdent("column", rawColumn)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("ALTER TABLE %s DROP COLUMN %s;", targetRef, quoteIdentForEngine(engine, col)), nil
}

func buildCreateIndexSQL(engine Engine, table, rawSchema, rawIndexName string, rawColumns []string, unique bool) (string, error) {
	targetRef, err := resolveTargetRef(engine, table, rawSchema)
	if err != nil {
		return "", err
	}
	idxName, err := validateIdent("index", rawIndexName)
	if err != nil {
		return "", err
	}
	if len(rawColumns) == 0 {
		return "", apierr.BadRequest("empty_columns", "at least one column is required")
	}
	quotedCols := make([]string, 0, len(rawColumns))
	for _, rawCol := range rawColumns {
		col, err := validateIdent("column", rawCol)
		if err != nil {
			return "", err
		}
		quotedCols = append(quotedCols, quoteIdentForEngine(engine, col))
	}
	prefix := "CREATE INDEX"
	if unique {
		prefix = "CREATE UNIQUE INDEX"
	}
	return fmt.Sprintf("%s %s ON %s (%s);", prefix, quoteIdentForEngine(engine, idxName), targetRef, strings.Join(quotedCols, ", ")), nil
}

func buildDropIndexSQL(engine Engine, rawTable, rawSchema, rawIndexName string) (string, error) {
	idxName, err := validateIdent("index", rawIndexName)
	if err != nil {
		return "", err
	}
	if engine == EngineMySQL {
		table, err := validateIdent("table", rawTable)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("DROP INDEX %s ON %s;", quoteMySQLIdent(idxName), quoteMySQLIdent(table)), nil
	}
	schema := strings.TrimSpace(rawSchema)
	if schema == "" {
		schema = "public"
	} else {
		schema, err = validateIdent("schema", schema)
		if err != nil {
			return "", err
		}
	}
	return fmt.Sprintf("DROP INDEX %s.%s;", quotePGIdent(schema), quotePGIdent(idxName)), nil
}

func (s *Service) execDDL(ctx context.Context, engine Engine, db, sql string) (QueryResult, error) {
	if engine == EngineMySQL {
		return s.execMySQL(ctx, db, sql, false)
	}
	return s.execPostgres(ctx, db, sql)
}

// CreateTable creates a new table in the specified database.
func (s *Service) CreateTable(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string, columns []ColumnDef) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	sql, err := buildCreateTableSQL(engine, table, rawSchema, columns)
	if err != nil {
		return QueryResult{}, err
	}
	return s.execDDL(ctx, engine, db, sql)
}

// AddColumn adds a column to an existing table.
func (s *Service) AddColumn(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema string, col ColumnDef) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	sql, err := buildAddColumnSQL(engine, table, rawSchema, col)
	if err != nil {
		return QueryResult{}, err
	}
	return s.execDDL(ctx, engine, db, sql)
}

// DropColumn drops a column from an existing table.
func (s *Service) DropColumn(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema, rawColumn string) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	sql, err := buildDropColumnSQL(engine, table, rawSchema, rawColumn)
	if err != nil {
		return QueryResult{}, err
	}
	return s.execDDL(ctx, engine, db, sql)
}

// CreateIndex creates an index on an existing table.
func (s *Service) CreateIndex(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema, rawIndexName string, rawColumns []string, unique bool) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	table, err := validateIdent("table", rawTable)
	if err != nil {
		return QueryResult{}, err
	}
	sql, err := buildCreateIndexSQL(engine, table, rawSchema, rawIndexName, rawColumns, unique)
	if err != nil {
		return QueryResult{}, err
	}
	return s.execDDL(ctx, engine, db, sql)
}

// DropIndex drops an index from the specified table/schema.
func (s *Service) DropIndex(ctx context.Context, rawEngine, rawDB, rawTable, rawSchema, rawIndexName string) (QueryResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return QueryResult{}, err
	}
	db, err := validateIdent("database", rawDB)
	if err != nil {
		return QueryResult{}, err
	}
	sql, err := buildDropIndexSQL(engine, rawTable, rawSchema, rawIndexName)
	if err != nil {
		return QueryResult{}, err
	}
	return s.execDDL(ctx, engine, db, sql)
}

func (s *Service) execMySQL(ctx context.Context, db, sql string, withHeader bool) (QueryResult, error) {
	path, err := exec.LookPath(s.cfg.MySQLBin)
	if err != nil {
		return QueryResult{}, apierr.New(http.StatusServiceUnavailable, "mysql_unavailable",
			fmt.Sprintf("mysql client %q is not installed on this server", s.cfg.MySQLBin))
	}

	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	args := []string{"--batch"}
	if !withHeader {
		args = append(args, "--skip-column-names")
	}
	args = append(args, "-u", s.cfg.MySQLRootUser)
	if s.cfg.MySQLHost != "" {
		args = append(args, "-h", s.cfg.MySQLHost)
	}
	if s.cfg.MySQLPort != "" {
		args = append(args, "-P", s.cfg.MySQLPort)
	}
	args = append(args, "-D", db, "-e", sql)

	cmd := exec.CommandContext(ctx, path, args...)
	if s.cfg.MySQLRootPass != "" {
		cmd.Env = append(os.Environ(), "MYSQL_PWD="+s.cfg.MySQLRootPass)
	}

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	start := time.Now()
	runErr := cmd.Run()
	elapsedMs := time.Since(start).Milliseconds()

	if runErr != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return QueryResult{}, apierr.New(http.StatusInternalServerError, "mysql_error", "query timed out after 30s")
		}
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = runErr.Error()
		}
		return QueryResult{}, apierr.BadRequest("query_error", detail)
	}

	return parseMySQLBatch(stdout.String(), withHeader, elapsedMs), nil
}

func parseMySQLBatch(raw string, withHeader bool, elapsedMs int64) QueryResult {
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	lines := strings.Split(strings.TrimSuffix(normalized, "\n"), "\n")
	if len(lines) == 0 || (len(lines) == 1 && lines[0] == "") {
		return QueryResult{
			Columns:    []string{},
			Rows:       [][]*string{},
			RowCount:   0,
			Message:    "Query executed successfully.",
			DurationMs: elapsedMs,
		}
	}

	startIdx := 0
	var cols []string
	if withHeader {
		cols = strings.Split(lines[0], "\t")
		startIdx = 1
	}

	rows := make([][]*string, 0, len(lines)-startIdx)
	for _, line := range lines[startIdx:] {
		if line == "" {
			continue
		}
		fields := strings.Split(line, "\t")
		row := make([]*string, len(fields))
		for i, f := range fields {
			if f == `\N` {
				row[i] = nil
				continue
			}
			v := unescapeMySQLBatch(f)
			row[i] = &v
		}
		rows = append(rows, row)
	}

	return QueryResult{
		Columns:    cols,
		Rows:       rows,
		RowCount:   len(rows),
		DurationMs: elapsedMs,
	}
}

func unescapeMySQLBatch(s string) string {
	if !strings.ContainsRune(s, '\\') {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			switch s[i+1] {
			case 't':
				b.WriteByte('\t')
				i++
				continue
			case 'n':
				b.WriteByte('\n')
				i++
				continue
			case 'r':
				b.WriteByte('\r')
				i++
				continue
			case '0':
				b.WriteByte(0)
				i++
				continue
			case '\\':
				b.WriteByte('\\')
				i++
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func (s *Service) execPostgres(ctx context.Context, db, sql string) (QueryResult, error) {
	psql, err := exec.LookPath("psql")
	if err != nil {
		return QueryResult{}, apierr.New(http.StatusServiceUnavailable, "postgres_unavailable",
			"psql client is not installed on this server")
	}

	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	runArgs := []string{"-U", "postgres", "-d", db, "--csv", "-v", "ON_ERROR_STOP=1", "-c", sql}
	start := time.Now()
	stdout, stderr, runErr := runCommand(ctx, psql, runArgs)
	if runErr != nil && strings.Contains(strings.ToLower(stderr), "peer authentication failed") {
		if runuser, lookErr := exec.LookPath("runuser"); lookErr == nil {
			ruArgs := append([]string{"-u", "postgres", "--", psql}, runArgs...)
			stdout, stderr, runErr = runCommand(ctx, runuser, ruArgs)
		}
	}
	elapsedMs := time.Since(start).Milliseconds()

	if runErr != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return QueryResult{}, apierr.New(http.StatusInternalServerError, "postgres_error", "query timed out after 30s")
		}
		detail := strings.TrimSpace(stderr)
		if detail == "" {
			detail = runErr.Error()
		}
		return QueryResult{}, apierr.BadRequest("query_error", detail)
	}

	return parsePostgresCSV(stdout, elapsedMs)
}

func runCommand(ctx context.Context, bin string, args []string) (string, string, error) {
	cmd := exec.CommandContext(ctx, bin, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stdout.String(), stderr.String(), err
}

func parsePostgresCSV(raw string, elapsedMs int64) (QueryResult, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return QueryResult{
			Columns:    []string{},
			Rows:       [][]*string{},
			RowCount:   0,
			Message:    "Query executed successfully.",
			DurationMs: elapsedMs,
		}, nil
	}

	r := csv.NewReader(strings.NewReader(raw))
	r.FieldsPerRecord = -1
	header, err := r.Read()
	if err != nil {
		if errors.Is(err, io.EOF) {
			return QueryResult{Columns: []string{}, Rows: [][]*string{}, DurationMs: elapsedMs}, nil
		}
		return QueryResult{
			Columns:    []string{},
			Rows:       [][]*string{},
			Message:    trimmed,
			DurationMs: elapsedMs,
		}, nil
	}

	// Non-SELECT statements (INSERT 0 1, CREATE TABLE, etc.) output a single command tag line.
	if len(header) == 1 && !strings.Contains(raw, "\n") &&
		(strings.HasPrefix(header[0], "INSERT ") ||
			strings.HasPrefix(header[0], "UPDATE ") ||
			strings.HasPrefix(header[0], "DELETE ") ||
			strings.HasPrefix(header[0], "CREATE ") ||
			strings.HasPrefix(header[0], "ALTER ") ||
			strings.HasPrefix(header[0], "DROP ") ||
			strings.HasPrefix(header[0], "GRANT ") ||
			strings.HasPrefix(header[0], "REVOKE ")) {
		return QueryResult{
			Columns:    []string{},
			Rows:       [][]*string{},
			Message:    header[0],
			DurationMs: elapsedMs,
		}, nil
	}

	rows := make([][]*string, 0)
	for {
		rec, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			break
		}
		row := make([]*string, len(rec))
		for i, v := range rec {
			val := v
			row[i] = &val
		}
		rows = append(rows, row)
	}

	return QueryResult{
		Columns:    header,
		Rows:       rows,
		RowCount:   len(rows),
		DurationMs: elapsedMs,
	}, nil
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
