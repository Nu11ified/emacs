#include <iostream>
#include <string_view>

constexpr int answer() { return 42; }

int main(int argc, char** argv) {
    if (argc == 2 && std::string_view(argv[1]) == "--self-test") {
        return answer() == 42 ? 0 : 1;
    }
    std::cout << "cpp:" << answer() << '\n';
    return 0;
}
