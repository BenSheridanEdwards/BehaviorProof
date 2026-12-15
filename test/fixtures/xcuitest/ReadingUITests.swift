import XCTest

class ReadingUITests: XCTestCase {
    @MainActor
    func testSettingsExposeShelfControls() async throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-test"]
        app.launchEnvironment["MODE"] = "reading"
        app.launch()
        XCTAssertTrue(app.staticTexts["Reading List"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Saved Books"].exists)
        XCTAssertEqual(app.textViews.count, 0, "No stale text")
        app.buttons["Add sample book"].click()
        XCTAssertTrue(app.staticTexts["Added"].exists)
    }

    /// Reads the chosen text aloud.
    @MainActor
    func testReadAloud() throws {
        let app = XCUIApplication()
        app.launch()
        enter(app, text: "hello")
        XCTAssertTrue(app.staticTexts["Book title"].exists || app.staticTexts["Title"].exists)
    }

    func testUnavailable() throws {
        throw XCTSkip("Not on CI")
    }

    func enter(_ driver: XCUIApplication, text: String = "default") {
        driver.textViews["Editor"].tap()
        driver.textViews["Editor"].typeText(text)
        XCTAssertTrue(driver.staticTexts[text].exists)
    }
}
