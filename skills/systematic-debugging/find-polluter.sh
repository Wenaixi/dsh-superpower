#!/usr/bin/env bash
# Bisection script to find which test creates unwanted files/state
# Usage: ./find-polluter.sh <file_or_dir_to_check> <test_pattern>
# Example: ./find-polluter.sh '.git' 'src/**/*.test.ts'

set -e

if [ $# -ne 2 ]; then
  echo "Usage: $0 <file_to_check> <test_pattern>"
  echo "Example: $0 '.git' 'src/**/*.test.ts'"
  exit 1
fi

POLLUTION_CHECK="$1"
TEST_PATTERN="$2"

echo "[INFO] Searching for test that creates: $POLLUTION_CHECK"
echo "Test pattern: $TEST_PATTERN"
echo ""

# Pollution that predates the run cannot be attributed to any test: every case
# would have to be skipped, and reporting "all tests clean" would be a lie.
if [ -e "$POLLUTION_CHECK" ]; then
  echo "[ERROR] Pollution already exists before any test ran: $POLLUTION_CHECK"
  echo "   Cannot attribute it to a test. Clean it up first, then re-run."
  exit 2
fi

# Get list of test files (find . emits ./-prefixed paths, so accept the
# pattern written with or without a leading ./)
TEST_PATTERN="${TEST_PATTERN#./}"
# find -path can't match '**/' against zero directory levels, so a pattern
# like src/**/*.test.ts would skip src/top.test.ts; also try the pattern
# with '**/' collapsed to cover files directly under the base directory.
TEST_FILES=$(find . \( -path "./$TEST_PATTERN" -o -path "./${TEST_PATTERN//\*\*\//}" \) | sort -u)
if [ -z "$TEST_FILES" ]; then
  TOTAL=0
else
  TOTAL=$(printf '%s\n' "$TEST_FILES" | wc -l | tr -d ' ')
fi

# Zero matches means no case can ever run: finishing with "all tests clean"
# would be a false green, same as the pre-existing-pollution case above.
if [ "$TOTAL" -eq 0 ]; then
  echo "[ERROR] no test files matched: $TEST_PATTERN"
  exit 2
fi

echo "Found $TOTAL test files"
echo ""

COUNT=0
# read -r keeps paths with spaces intact; a plain `for` over $TEST_FILES splits
# them on IFS and runs each fragment as a separate test.
while IFS= read -r TEST_FILE; do
  [ -n "$TEST_FILE" ] || continue
  COUNT=$((COUNT + 1))

  # Pollution appearing between cases is not attributable either (an external
  # process may have created it), so stop instead of finishing with a false green.
  if [ -e "$POLLUTION_CHECK" ]; then
    echo "[ERROR] Pollution appeared outside a test run: $POLLUTION_CHECK"
    echo "   Cannot attribute it to a test. Clean it up first, then re-run."
    exit 2
  fi

  echo "[$COUNT/$TOTAL] Testing: $TEST_FILE"

  # Run the test
  npm test "$TEST_FILE" > /dev/null 2>&1 || true

  # Check if pollution appeared
  if [ -e "$POLLUTION_CHECK" ]; then
    echo ""
    echo "[HIT] FOUND POLLUTER!"
    echo "   Test: $TEST_FILE"
    echo "   Created: $POLLUTION_CHECK"
    echo ""
    echo "Pollution details:"
    ls -la "$POLLUTION_CHECK"
    echo ""
    echo "To investigate:"
    echo "  npm test $TEST_FILE    # Run just this test"
    echo "  cat $TEST_FILE         # Review test code"
    exit 1
  fi
done <<< "$TEST_FILES"

echo ""
echo "[OK] No polluter found - all tests clean!"
exit 0
