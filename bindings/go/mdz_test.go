package mdz

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestExample(t *testing.T) {
	doc, err := Open("../../examples/example-document.mdz")
	if err != nil || !strings.Contains(doc.Markdown, "MDZ") {
		t.Fatalf("read example: %v", err)
	}
}

func TestSharedCases(t *testing.T) {
	root := os.Getenv("MDZ_FIXTURES")
	if root == "" {
		t.Skip("see bindings/README.md for shared fixtures")
	}
	for _, name := range []string{"canonical", "legacy", "default", "bad-char", "control", "trailing-dot", "trailing-space", "long-path", "unknown-version", "bad-version", "no-entry", "ambiguous", "unsafe", "missing", "oversize", "invalid-utf8", "no-version", "wrong-type"} {
		t.Run(name, func(t *testing.T) {
			doc, err := Open(filepath.Join(root, name+".mdz"))
			if name != "canonical" && name != "legacy" && name != "default" {
				if err == nil {
					t.Fatal("accepted invalid archive")
				}
				return
			}
			want := Document{"2.0.0", "pages/intro.md", "## Hello, 世界\n"}
			if name == "legacy" || name == "default" {
				want.Version = "1.1.0"
			}
			if name == "default" {
				want.EntryPoint = "document.md"
			}
			if err != nil || doc != want {
				t.Fatalf("got %+v, %v", doc, err)
			}
		})
	}
}
