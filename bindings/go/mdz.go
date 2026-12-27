// Package mdz reads the primary Markdown entry in MDZ archives.
package mdz

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Document holds a decoded primary Markdown document.
type Document struct {
	Version    string
	EntryPoint string
	Markdown   string
}

func read(file *zip.File, max int64) ([]byte, error) {
	if file == nil || !file.Mode().IsRegular() {
		return nil, errors.New("missing or non-regular entry")
	}
	stream, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer stream.Close()
	data, err := io.ReadAll(io.LimitReader(stream, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max || !utf8.Valid(data) {
		return nil, fmt.Errorf("%s exceeds size limit or is not UTF-8", file.Name)
	}
	return data, nil
}

var supportedVersion = regexp.MustCompile(`^(1\.(0|[1-9][0-9]*)|2\.0)\.(0|[1-9][0-9]*)$`)

func validPath(path string) bool {
	if !fs.ValidPath(path) || utf8.RuneCountInString(path) > 255 ||
		strings.ContainsAny(path, "<>:\"|?*\\") || strings.IndexFunc(path, unicode.IsControl) >= 0 {
		return false
	}
	for _, part := range strings.Split(path, "/") {
		if strings.HasSuffix(part, " ") || strings.HasSuffix(part, ".") {
			return false
		}
	}
	return true
}

// Open reads a local file without extracting any entries to disk.
func Open(path string) (Document, error) {
	archive, err := zip.OpenReader(path)
	if err != nil {
		return Document{}, err
	}
	defer archive.Close()
	if len(archive.File) > 10000 {
		return Document{}, errors.New("too many entries")
	}
	files := make(map[string]*zip.File)
	for _, file := range archive.File {
		if !validPath(strings.TrimSuffix(file.Name, "/")) {
			return Document{}, errors.New("unsafe archive path")
		}
		if files[file.Name] != nil {
			return Document{}, fmt.Errorf("duplicate entry %q", file.Name)
		}
		files[file.Name] = file
	}
	data, err := read(files["manifest.json"], 1<<20)
	if err != nil {
		return Document{}, fmt.Errorf("manifest: %w", err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return Document{}, err
	}
	value, legacy := fields["mdz_version"], fields["mdx_version"]
	if (value == nil) == (legacy == nil) {
		return Document{}, errors.New("expected one version field")
	}
	if value == nil {
		value = legacy
	}
	var doc Document
	if json.Unmarshal(value, &doc.Version) != nil || !supportedVersion.MatchString(doc.Version) {
		return Document{}, errors.New("invalid version")
	}
	var content map[string]json.RawMessage
	if json.Unmarshal(fields["content"], &content) != nil || content == nil {
		return Document{}, errors.New("invalid content")
	}
	if strings.HasPrefix(doc.Version, "1.") {
		doc.EntryPoint = "document.md"
	}
	if entry, ok := content["entry_point"]; ok {
		if string(entry) == "null" || json.Unmarshal(entry, &doc.EntryPoint) != nil {
			return Document{}, errors.New("invalid entry point")
		}
	}
	name := doc.EntryPoint
	if !validPath(name) || name == "manifest.json" {
		return Document{}, errors.New("unsafe entry point")
	}
	body, err := read(files[name], 16<<20)
	if err != nil {
		return Document{}, fmt.Errorf("document: %w", err)
	}
	doc.Markdown = string(body)
	return doc, nil
}
