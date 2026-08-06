package main

import "testing"

func TestAnswer(t *testing.T) {
	if answer() != 42 {
		t.Fatalf("answer() = %d", answer())
	}
}
